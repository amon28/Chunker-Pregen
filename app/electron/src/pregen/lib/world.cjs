'use strict';
// Java world discovery and metadata: level.dat, players, spawn, dimensions, lock state.
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');
const nbt = require('./nbt.cjs');

const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const MC_DIR = path.join(APPDATA, '.minecraft');

function savesRoots() {
  const roots = [{ label: 'Minecraft', dir: path.join(MC_DIR, 'saves') }];
  const add = (label, base, sub) => {
    let names = []; try { names = fs.readdirSync(base); } catch { return; }
    for (const n of names) roots.push({ label: `${label}: ${n}`, dir: path.join(base, n, ...sub) });
  };
  add('Prism', path.join(APPDATA, 'PrismLauncher', 'instances'), ['minecraft', 'saves']);
  add('Prism', path.join(APPDATA, 'PrismLauncher', 'instances'), ['.minecraft', 'saves']);
  add('Modrinth', path.join(APPDATA, 'ModrinthApp', 'profiles'), ['saves']);
  add('Modrinth', path.join(APPDATA, 'com.modrinth.theseus', 'profiles'), ['saves']);
  add('CurseForge', path.join(os.homedir(), 'curseforge', 'minecraft', 'Instances'), ['saves']);
  return roots.filter((r) => { try { return fs.statSync(r.dir).isDirectory(); } catch { return false; } });
}

function readLevel(dir) {
  try { return nbt.readFile(path.join(dir, 'level.dat')).Data || null; } catch { return null; }
}

function listWorlds() {
  const out = [];
  for (const root of savesRoots()) {
    let names = []; try { names = fs.readdirSync(root.dir); } catch { continue; }
    for (const n of names) {
      const dir = path.join(root.dir, n);
      if (!fs.existsSync(path.join(dir, 'level.dat'))) continue;
      const d = readLevel(dir);
      out.push({
        dir, folder: n, source: root.label,
        name: d && d.LevelName ? d.LevelName : n,
        version: d && d.Version ? d.Version.Name : '?',
        lastPlayed: d ? d.LastPlayed || 0 : 0,
        hasIcon: fs.existsSync(path.join(dir, 'icon.png')),
      });
    }
  }
  out.sort((a, b) => b.lastPlayed - a.lastPlayed);
  return out;
}

// Region directory for a dimension id like "minecraft:overworld" in either the 26.x or legacy layout.
function regionDir(dir, dim) {
  const [ns, name] = dim.includes(':') ? dim.split(':') : ['minecraft', dim];
  const modern = path.join(dir, 'dimensions', ns, name, 'region');
  if (fs.existsSync(modern)) return modern;
  if (dim === 'minecraft:overworld') return path.join(dir, 'region');
  if (dim === 'minecraft:the_nether') return path.join(dir, 'DIM-1', 'region');
  if (dim === 'minecraft:the_end') return path.join(dir, 'DIM1', 'region');
  return modern;
}

function countRegions(rdir) {
  try { return fs.readdirSync(rdir).filter((n) => /^r\.-?\d+\.-?\d+\.mca$/.test(n)).length; } catch { return 0; }
}

function listDimensions(dir) {
  const dims = new Map();
  for (const id of ['minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end']) dims.set(id, countRegions(regionDir(dir, id)));
  const base = path.join(dir, 'dimensions');
  let nss = []; try { nss = fs.readdirSync(base); } catch {}
  for (const ns of nss) {
    let names = []; try { names = fs.readdirSync(path.join(base, ns)); } catch { continue; }
    for (const n of names) {
      const id = `${ns}:${n}`;
      if (!dims.has(id) && fs.existsSync(path.join(base, ns, n, 'region'))) dims.set(id, countRegions(path.join(base, ns, n, 'region')));
    }
  }
  return [...dims.entries()].map(([id, regions]) => ({ id, regions, label: dimLabel(id) }));
}
function dimLabel(id) {
  return { 'minecraft:overworld': 'Overworld', 'minecraft:the_nether': 'Nether', 'minecraft:the_end': 'The End' }[id] || id;
}

function userNames(dir) {
  // usercache.json sits next to the saves folder's parent (the game directory)
  const names = {};
  for (const f of [path.join(dir, '..', '..', 'usercache.json'), path.join(MC_DIR, 'usercache.json')]) {
    try { for (const e of JSON.parse(fs.readFileSync(f, 'utf8'))) if (e.uuid && e.name && !names[e.uuid]) names[e.uuid] = e.name; } catch {}
  }
  return names;
}

function uuidFromInts(a) {
  if (!Array.isArray(a) || a.length !== 4) return null;
  const h = a.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function normDim(d) {
  if (typeof d === 'number') return d === -1 ? 'minecraft:the_nether' : d === 1 ? 'minecraft:the_end' : 'minecraft:overworld';
  return typeof d === 'string' ? d : 'minecraft:overworld';
}

function players(dir, level) {
  const names = userNames(dir);
  const out = [];
  const seen = new Set();
  for (const sub of [path.join('players', 'data'), 'playerdata']) {
    let files = []; try { files = fs.readdirSync(path.join(dir, sub)); } catch { continue; }
    for (const f of files) {
      if (!f.endsWith('.dat')) continue;
      const uuid = f.slice(0, -4);
      if (uuid === '00000000-0000-0000-0000-000000000000' || seen.has(uuid)) continue;
      try {
        const p = nbt.readFile(path.join(dir, sub, f));
        if (!Array.isArray(p.Pos)) continue;
        seen.add(uuid);
        out.push({ uuid, name: names[uuid] || 'Player ' + uuid.slice(0, 4), x: Math.round(p.Pos[0]), y: Math.round(p.Pos[1]), z: Math.round(p.Pos[2]), dim: normDim(p.Dimension) });
      } catch {}
    }
  }
  const sp = level && level.Player;
  if (sp && Array.isArray(sp.Pos)) {
    const uuid = uuidFromInts(sp.UUID) || 'singleplayer';
    if (!seen.has(uuid)) out.push({ uuid, name: names[uuid] || 'Singleplayer', x: Math.round(sp.Pos[0]), y: Math.round(sp.Pos[1]), z: Math.round(sp.Pos[2]), dim: normDim(sp.Dimension) });
  }
  return out;
}

function spawn(level) {
  if (!level) return null;
  if (level.spawn && Array.isArray(level.spawn.pos)) return { x: level.spawn.pos[0], y: level.spawn.pos[1], z: level.spawn.pos[2], dim: level.spawn.dimension || 'minecraft:overworld' };
  if (typeof level.SpawnX === 'number') return { x: level.SpawnX, y: level.SpawnY, z: level.SpawnZ, dim: 'minecraft:overworld' };
  return null;
}

// Minecraft holds an OS lock on session.lock while the world is open.
function isLocked(dir) {
  const f = path.join(dir, 'session.lock');
  if (!fs.existsSync(f)) return false;
  try { fs.readFileSync(f); return false; } catch (e) { return e.code === 'EBUSY' || e.code === 'EPERM' || e.code === 'EACCES'; }
}

function worldInfo(dir) {
  const level = readLevel(dir);
  if (!level) throw new Error('No readable level.dat in ' + dir);
  return {
    dir, folder: path.basename(dir), parent: path.dirname(dir),
    name: level.LevelName || path.basename(dir),
    version: level.Version ? level.Version.Name : null,
    dataVersion: level.DataVersion || (level.Version && level.Version.Id) || null,
    hasIcon: fs.existsSync(path.join(dir, 'icon.png')),
    spawn: spawn(level),
    players: players(dir, level),
    dimensions: listDimensions(dir),
    locked: isLocked(dir),
  };
}

// A Bedrock world (level.dat with an 8-byte header, little-endian NBT, chunks in db/). Players live in the
// LevelDB, so only the name and spawn are read.
function isBedrock(dir) {
  return fs.existsSync(path.join(dir, 'db')) && fs.existsSync(path.join(dir, 'level.dat'));
}
function bedrockInfo(dir) {
  let level = {};
  try { level = nbt.parse(fs.readFileSync(path.join(dir, 'level.dat')).subarray(8), true); } catch {}
  let name = level.LevelName;
  try { name = fs.readFileSync(path.join(dir, 'levelname.txt'), 'utf8').trim() || name; } catch {}
  const spawn = typeof level.SpawnX === 'number' && level.SpawnY < 32000
    ? { x: level.SpawnX, y: level.SpawnY, z: level.SpawnZ, dim: 'minecraft:overworld' } : null;
  return {
    dir, folder: path.basename(dir), parent: path.dirname(dir), format: 'bedrock',
    name: name || path.basename(dir), version: Array.isArray(level.lastOpenedWithVersion) ? level.lastOpenedWithVersion.slice(0, 3).join('.') : null,
    hasIcon: false, spawn, players: [], dimensions: [], locked: false,
  };
}

// Rewrite Data.LevelName inside level.dat (string payload is length-prefixed, so a splice is safe).
function setLevelName(dir, newName) {
  const f = path.join(dir, 'level.dat');
  const raw = fs.readFileSync(f);
  const gz = raw[0] === 0x1f && raw[1] === 0x8b;
  const data = gz ? zlib.gunzipSync(raw) : raw;
  const key = Buffer.concat([Buffer.from([8, 0, 9]), Buffer.from('LevelName', 'ascii')]);
  const at = data.indexOf(key);
  if (at < 0) return false;
  const p = at + key.length;
  const oldLen = data.readUInt16BE(p);
  const nb = Buffer.from(newName, 'utf8');
  const len = Buffer.alloc(2); len.writeUInt16BE(nb.length);
  const out = Buffer.concat([data.subarray(0, p), len, nb, data.subarray(p + 2 + oldLen)]);
  nbt.parse(out); // sanity check before writing
  fs.writeFileSync(f, gz ? zlib.gzipSync(out) : out);
  return true;
}

module.exports = { MC_DIR, listWorlds, worldInfo, regionDir, isLocked, setLevelName, dimLabel, isBedrock, bedrockInfo };
