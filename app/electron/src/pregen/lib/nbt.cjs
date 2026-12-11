'use strict';
// Minimal NBT reader: big-endian (Java Edition), or little-endian with le = true (Bedrock level.dat).
// Long arrays stay as raw Buffers ({longs: Buffer, n}) so heightmaps and block states can be unpacked lazily.
const zlib = require('zlib');

function parse(buf, le = false) {
  let p = 0;
  const E = le ? 'LE' : 'BE';
  const u8 = () => buf[p++];
  const i16 = () => { const v = buf['readInt16' + E](p); p += 2; return v; };
  const u16 = () => { const v = buf['readUInt16' + E](p); p += 2; return v; };
  const i32 = () => { const v = buf['readInt32' + E](p); p += 4; return v; };
  const str = () => { const n = u16(); const s = buf.toString('utf8', p, p + n); p += n; return s; };
  function payload(t) {
    switch (t) {
      case 1: { const v = buf.readInt8(p); p += 1; return v; }
      case 2: return i16();
      case 3: return i32();
      case 4: { const v = Number(buf['readBigInt64' + E](p)); p += 8; return v; }
      case 5: { const v = buf['readFloat' + E](p); p += 4; return v; }
      case 6: { const v = buf['readDouble' + E](p); p += 8; return v; }
      case 7: { const n = i32(); const v = buf.subarray(p, p + n); p += n; return v; }
      case 8: return str();
      case 9: { const et = u8(); const n = i32(); const a = new Array(Math.max(n, 0)); for (let i = 0; i < n; i++) a[i] = payload(et); return a; }
      case 10: { const o = {}; for (;;) { const tt = u8(); if (tt === 0) return o; const k = str(); o[k] = payload(tt); } }
      case 11: { const n = i32(); const a = new Array(n); for (let i = 0; i < n; i++) a[i] = i32(); return a; }
      case 12: { const n = i32(); const v = { longs: buf.subarray(p, p + n * 8), n }; p += n * 8; return v; }
      default: throw new Error('bad NBT tag ' + t + ' at ' + p);
    }
  }
  const t = u8();
  if (t !== 10) throw new Error('NBT root is not a compound');
  str();
  return payload(10);
}

// Read value #index from a packed long array where values never span two longs (1.16+ format).
function unpack(la, bits, index) {
  const perLong = Math.floor(64 / bits);
  const li = Math.floor(index / perLong);
  if (li >= la.n) return 0;
  const o = (index - li * perLong) * bits;
  const hi = la.longs.readUInt32BE(li * 8), lo = la.longs.readUInt32BE(li * 8 + 4);
  const mask = bits >= 32 ? 0xffffffff : (1 << bits) - 1;
  let v;
  if (o >= 32) v = hi >>> (o - 32);
  else if (o + bits <= 32) v = lo >>> o;
  else v = (lo >>> o) | (hi << (32 - o));
  return (v & mask) >>> 0;
}

function readFile(file) {
  const raw = require('fs').readFileSync(file);
  const data = raw[0] === 0x1f && raw[1] === 0x8b ? zlib.gunzipSync(raw) : raw;
  return parse(data);
}

module.exports = { parse, unpack, readFile };
