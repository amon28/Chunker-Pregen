'use strict';
// Worker thread: renders one region (.mca) to a 512x512 top-down PNG and/or returns chunk statuses.
const { parentPort } = require('worker_threads');
const path = require('path');
const nbt = require('./nbt.cjs');
const region = require('./region.cjs');
const colors = require('./colors.cjs');
const png = require('./png.cjs');

const AIR = new Set(['air', 'cave_air', 'void_air', 'light', 'structure_void', 'barrier']);
const WATERY = new Set(['water', 'bubble_column', 'kelp', 'kelp_plant', 'seagrass', 'tall_seagrass']);

// Palette entries come in several shapes:
//   "minecraft:stone"                       26.x, block without properties
//   {"": "minecraft:deepslate"}             26.x heterogeneous list wrapping a string
//   {id: "...", properties: {...}}          26.x block with properties
//   {Name: "...", Properties: {...}}        1.13 - 1.21
function entryName(e) {
  if (typeof e === 'string') return e;
  if (!e) return 'air';
  if (typeof e.id === 'string') return e.id;
  if (typeof e.Name === 'string') return e.Name;
  if (typeof e[''] === 'string') return e[''];
  return 'air';
}
function shortName(full) {
  let s = full;
  const b = s.indexOf('['); if (b >= 0) s = s.slice(0, b);
  const c = s.indexOf(':'); if (c >= 0) s = s.slice(c + 1);
  return s;
}
function isWaterlogged(e) {
  if (typeof e === 'string') return e.includes('waterlogged=true');
  if (!e) return false;
  if (typeof e[''] === 'string') return e[''].includes('waterlogged=true');
  const p = e.properties || e.Properties;
  return !!(p && p.waterlogged === 'true');
}

class ChunkView {
  constructor(tag) {
    const lvl = tag.Level || tag; // pre-1.18 chunks nest under Level
    this.sections = new Map();
    let minSec = Infinity;
    for (const s of lvl.sections || lvl.Sections || []) {
      if (typeof s.Y !== 'number') continue;
      this.sections.set(s.Y, s);
      if (s.block_states && s.Y < minSec) minSec = s.Y;
    }
    this.minY = typeof lvl.yPos === 'number' ? lvl.yPos * 16 : (minSec === Infinity ? 0 : minSec * 16);
    let maxSec = -Infinity; for (const y of this.sections.keys()) if (y > maxSec) maxSec = y;
    this.maxY = maxSec === -Infinity ? this.minY : maxSec * 16 + 15;
    const hm = lvl.Heightmaps || {};
    this.mb = hm.MOTION_BLOCKING || hm.WORLD_SURFACE || null;
    this.of = hm.OCEAN_FLOOR || null;
    this.hmBits = this.mb ? Math.floor(64 / Math.ceil(256 / this.mb.n)) : 9;
    this.ofBits = this.of ? Math.floor(64 / Math.ceil(256 / this.of.n)) : 9;
  }
  height(x, z) { return this.mb ? nbt.unpack(this.mb, this.hmBits, z * 16 + x) : 0; }
  floor(x, z) { return this.of ? nbt.unpack(this.of, this.ofBits, z * 16 + x) : 0; }
  block(x, y, z) {
    const s = this.sections.get(y >> 4);
    if (!s || !s.block_states) return 'air';
    const pal = s.block_states.palette;
    if (!pal || !pal.length) return 'air';
    if (pal.length === 1 || !s.block_states.data) return pal[0];
    const bits = Math.max(4, Math.ceil(Math.log2(pal.length)));
    const v = nbt.unpack(s.block_states.data, bits, ((y & 15) << 8) | (z << 4) | x);
    return pal[v] !== undefined ? pal[v] : 'air';
  }
  biome(x, y, z) {
    const s = this.sections.get(y >> 4);
    if (!s || !s.biomes || !s.biomes.palette || !s.biomes.palette.length) return 'plains';
    const pal = s.biomes.palette;
    let e;
    if (pal.length === 1 || !s.biomes.data) e = pal[0];
    else {
      const bits = Math.max(1, Math.ceil(Math.log2(pal.length)));
      e = pal[nbt.unpack(s.biomes.data, bits, (((y & 15) >> 2) << 4) | ((z >> 2) << 2) | (x >> 2))];
    }
    return shortName(entryName(e));
  }
}

function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }

function colorFor(name, biome) {
  const c = colors.blockColor(name);
  if (!c.tint) return c.rgb;
  const t = colors.biomeTint(biome);
  if (c.tint === 'grass') return t[0];
  if (c.tint === 'foliage') return mix(t[1], [20, 40, 10], 0.12);
  return t[2];
}

function render(file, rx, rz, dim) {
  const W = 512;
  const rgba = Buffer.alloc(W * W * 4);
  const heights = new Float32Array(W * W).fill(NaN);
  const water = new Uint8Array(W * W);
  const status = new Uint8Array(1024);
  const nether = /the_nether$/.test(dim || '');
  const buf = region.readRegionBuffer(file);
  for (const c of region.chunks(buf, rx, rz, path.dirname(file))) {
    let tag;
    try { tag = nbt.parse(c.data); } catch { status[c.i] = 1; continue; }
    status[c.i] = region.chunkStatus(tag);
    if (status[c.i] !== 2) continue; // only draw finished terrain
    let cv;
    try { cv = new ChunkView(tag); } catch { continue; }
    const ox = (c.cx & 31) * 16, oz = (c.cz & 31) * 16;
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        let y, e, name;
        if (nether) {
          // skip the bedrock roof: find the first air below y=120, then the first block under it
          y = Math.min(cv.maxY, 120);
          while (y > cv.minY && !AIR.has(shortName(entryName(cv.block(x, y, z))))) y--;
          while (y > cv.minY && AIR.has(shortName(entryName(cv.block(x, y, z))))) y--;
          e = cv.block(x, y, z);
        } else {
          const h = cv.height(x, z);
          if (h <= 0) continue;
          y = cv.minY + h - 1;
          e = cv.block(x, y, z);
          let guard = 0;
          while (AIR.has(shortName(entryName(e))) && y > cv.minY && guard++ < 24) { y--; e = cv.block(x, y, z); }
        }
        name = shortName(entryName(e));
        if (AIR.has(name)) continue;
        const biome = cv.biome(x, y, z);
        let rgb;
        const idx = (oz + z) * W + ox + x;
        if (WATERY.has(name) || isWaterlogged(e)) {
          const fy = cv.minY + cv.floor(x, z) - 1;
          const depth = Math.max(0, y - fy);
          const floorName = shortName(entryName(cv.block(x, fy, z)));
          const floorRgb = AIR.has(floorName) || WATERY.has(floorName) ? [60, 60, 70] : colorFor(floorName, biome);
          const wc = colors.biomeTint(biome)[2];
          const a = Math.min(0.93, 0.5 + depth * 0.055);
          rgb = mix(floorRgb, wc, a);
          rgb = mix(rgb, [10, 20, 60], Math.min(0.35, depth * 0.012));
          water[idx] = 1;
        } else rgb = colorFor(name, biome);
        heights[idx] = y;
        const p = idx * 4;
        rgba[p] = rgb[0]; rgba[p + 1] = rgb[1]; rgba[p + 2] = rgb[2]; rgba[p + 3] = 255;
      }
    }
  }
  // relief shading against the north (and west) neighbour, like an in-game map
  for (let z = 0; z < W; z++) {
    for (let x = 0; x < W; x++) {
      const idx = z * W + x;
      const h = heights[idx];
      if (Number.isNaN(h)) continue;
      let f = 1;
      if (!water[idx]) {
        const n = z > 0 ? heights[idx - W] : NaN;
        const w = x > 0 ? heights[idx - 1] : NaN;
        let d = 0, k = 0;
        if (!Number.isNaN(n)) { d += h - n; k++; }
        if (!Number.isNaN(w)) { d += (h - w) * 0.5; k++; }
        if (k) f = 1 + Math.max(-5, Math.min(5, d)) * 0.045;
        f += Math.max(-0.12, Math.min(0.12, (h - 64) * 0.0012));
      }
      const p = idx * 4;
      rgba[p] = Math.max(0, Math.min(255, rgba[p] * f));
      rgba[p + 1] = Math.max(0, Math.min(255, rgba[p + 1] * f));
      rgba[p + 2] = Math.max(0, Math.min(255, rgba[p + 2] * f));
    }
  }
  return { png: png.encode(rgba, W, W), status };
}

parentPort.on('message', (msg) => {
  const { id, kind, file, rx, rz, dim } = msg;
  try {
    if (kind === 'status') {
      const status = region.regionStatuses(file, rx, rz);
      parentPort.postMessage({ id, status }, [status.buffer]);
    } else {
      const r = render(file, rx, rz, dim);
      const ab = r.png.buffer.slice(r.png.byteOffset, r.png.byteOffset + r.png.length);
      parentPort.postMessage({ id, png: ab, status: r.status }, [ab, r.status.buffer]);
    }
  } catch (err) {
    parentPort.postMessage({ id, error: String(err && err.stack || err) });
  }
});
