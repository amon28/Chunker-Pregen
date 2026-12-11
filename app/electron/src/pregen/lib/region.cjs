'use strict';
// Anvil region files (.mca): list chunks, read & decompress chunk NBT, read generation status.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const nbt = require('./nbt.cjs');

const STATUS_NONE = 0, STATUS_PARTIAL = 1, STATUS_FULL = 2;

function readRegionBuffer(file) {
  try { return fs.readFileSync(file); } catch { return null; }
}

// Yields {i, cx, cz, data(Buffer, decompressed)} for every chunk present.
function* chunks(buf, rx, rz, externalDir) {
  if (!buf || buf.length < 8192) return;
  for (let i = 0; i < 1024; i++) {
    const off = (buf[i * 4] << 16) | (buf[i * 4 + 1] << 8) | buf[i * 4 + 2];
    const cnt = buf[i * 4 + 3];
    if (!off || !cnt) continue;
    const start = off * 4096;
    if (start + 5 > buf.length) continue;
    const len = buf.readInt32BE(start);
    let comp = buf[start + 4];
    const cx = rx * 32 + (i & 31), cz = rz * 32 + (i >> 5);
    let raw;
    if (comp & 0x80) { // oversized chunk stored in c.x.z.mcc
      comp &= 0x7f;
      try { raw = fs.readFileSync(path.join(externalDir || '', `c.${cx}.${cz}.mcc`)); } catch { continue; }
    } else {
      if (len <= 1 || start + 4 + len > buf.length) continue;
      raw = buf.subarray(start + 5, start + 4 + len);
    }
    let data;
    try {
      if (comp === 2) data = zlib.inflateSync(raw);
      else if (comp === 1) data = zlib.gunzipSync(raw);
      else if (comp === 3) data = raw;
      else continue; // LZ4 (4) / custom (127) not supported
    } catch { continue; }
    yield { i, cx, cz, data };
  }
}

function chunkStatus(tag) {
  const s = tag.Status !== undefined ? tag.Status : tag.status;
  if (typeof s !== 'string') return tag.Level ? legacyStatus(tag.Level) : STATUS_PARTIAL;
  return /(^|:)full$/.test(s) ? STATUS_FULL : STATUS_PARTIAL;
}
function legacyStatus(level) {
  const s = level.Status;
  if (typeof s === 'string') return /(^|:)(full|postprocessed|fullchunk)$/.test(s) ? STATUS_FULL : STATUS_PARTIAL;
  return level.TerrainPopulated ? STATUS_FULL : STATUS_PARTIAL;
}

// Fast status scan of a whole region -> Uint8Array(1024)
function regionStatuses(file, rx, rz) {
  const out = new Uint8Array(1024);
  const buf = readRegionBuffer(file);
  for (const c of chunks(buf, rx, rz, path.dirname(file))) {
    try { out[c.i] = chunkStatus(nbt.parse(c.data)); } catch { out[c.i] = STATUS_PARTIAL; }
  }
  return out;
}

function listRegions(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const out = [];
  for (const n of names) {
    const m = /^r\.(-?\d+)\.(-?\d+)\.mca$/.exec(n);
    if (!m) continue;
    let st; try { st = fs.statSync(path.join(dir, n)); } catch { continue; }
    if (st.size < 8192) continue;
    out.push({ rx: +m[1], rz: +m[2], file: path.join(dir, n), size: st.size, mtime: st.mtimeMs });
  }
  return out;
}

// Clear header entries of chunks that are not fully generated. Returns count removed.
function trimPartial(file, rx, rz) {
  const buf = readRegionBuffer(file);
  const drop = [];
  let kept = 0;
  for (const c of chunks(buf, rx, rz, path.dirname(file))) {
    let st; try { st = chunkStatus(nbt.parse(c.data)); } catch { st = STATUS_PARTIAL; }
    if (st === STATUS_FULL) kept++; else drop.push(c.i);
  }
  if (drop.length) {
    const fd = fs.openSync(file, 'r+');
    const zero = Buffer.alloc(4);
    try { for (const i of drop) { fs.writeSync(fd, zero, 0, 4, i * 4); fs.writeSync(fd, zero, 0, 4, 4096 + i * 4); } }
    finally { fs.closeSync(fd); }
  }
  return { removed: drop.length, kept };
}

module.exports = { chunks, chunkStatus, regionStatuses, listRegions, trimPartial, readRegionBuffer, STATUS_NONE, STATUS_PARTIAL, STATUS_FULL };
