'use strict';
// Chunk Pregen backend for the Chunker app: a local HTTP server (127.0.0.1 only) that serves the
// pre-generation UI and API for the world copies Chunker has opened. Every URL is under a random
// token path, and only world folders registered with allow() can be read or generated.
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const world = require('./lib/world.cjs');
const region = require('./lib/region.cjs');
const { Pool } = require('./lib/pool.cjs');
const { Job } = require('./lib/job.cjs');

const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png' };

async function dirSize(dir) {
  let total = 0;
  let entries = [];
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) total += await dirSize(f);
    else if (e.isFile()) { try { total += (await fsp.stat(f)).size; } catch {} }
  }
  return total;
}

class PregenServer {
  constructor({ dataDir, log }) {
    this.dataDir = dataDir;
    this.cache = path.join(dataDir, 'cache');
    this.logger = log || console;
    this.token = crypto.randomBytes(18).toString('hex');
    this.allowed = new Set();
    this.previews = new Map();
    this.clients = new Set();
    this.mem = new Map();
    this.inflight = new Map();
    this.pool = null;
    this.job = null;
    this.watch = null;
    this.stateTimer = null;
    this.server = null;
    this.port = 0;
  }

  // ------------------------------------------------------------ lifecycle
  async start() {
    if (this.server) return this.port;
    fs.mkdirSync(this.cache, { recursive: true });
    this.pool = new Pool();
    this.server = http.createServer((req, res) => { this.handle(req, res); });
    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => resolve());
    });
    this.port = this.server.address().port;
    this.logger.info(`Chunk Pregen server on 127.0.0.1:${this.port}`);
    return this.port;
  }

  url(dir) {
    return `http://127.0.0.1:${this.port}/${this.token}/?embed=1&dir=${encodeURIComponent(dir)}`;
  }

  // The map-based pruning editor for one dimension of the world.
  pruneUrl(dir, dim) {
    return `http://127.0.0.1:${this.port}/${this.token}/prune.html?dir=${encodeURIComponent(dir)}&dim=${encodeURIComponent(dim || 'minecraft:overworld')}`;
  }

  // previewDir: where Chunker writes its world preview (map.bin and region PNGs) for this world, used to map
  // worlds this server can't read itself, such as Bedrock worlds.
  allow(dir, previewDir) {
    this.allowed.add(path.resolve(dir));
    if (previewDir) this.previews.set(path.resolve(dir), path.resolve(previewDir));
  }

  // Chunker's preview summary: per dimension, the regions and which of their chunks exist.
  async previewMap(dir) {
    const pdir = this.previews.get(dir);
    if (!pdir) return { ready: false };
    let buf;
    try { buf = await fsp.readFile(path.join(pdir, 'map.bin')); } catch { return { ready: false }; }
    const dims = {};
    let p = 0, total = 0;
    const count = buf.readInt32LE(p); p += 4;
    for (let w = 0; w < count; w++) {
      const n = buf.readUInt16LE(p); p += 2;
      const id = buf.toString('utf8', p, p + n); p += n;
      p += 16; // bounds
      const regions = [];
      const rc = buf.readInt32LE(p); p += 4;
      for (let r = 0; r < rc; r++) {
        const rx = buf.readInt32LE(p), rz = buf.readInt32LE(p + 4); p += 8;
        const chunks = Buffer.alloc(1024);
        // Chunker's bit index is (x << 5) | z; the map uses x + z * 32
        for (let bit = 0; bit < 1024; bit++) {
          if (buf[p + (bit >> 3)] & (1 << (bit & 7))) { chunks[(bit >> 5) + (bit & 31) * 32] = 1; total++; }
        }
        p += 128;
        regions.push({ rx, rz, sectors: chunks.toString('base64') });
      }
      dims[id] = { regions };
    }
    return { ready: true, dims, totalChunks: total, inputBytes: await dirSize(world.isBedrock(dir) ? path.join(dir, 'db') : dir) };
  }

  // Per region, the size of every chunk in 4 KiB sectors (from the region header), for size estimates.
  async chunkSizes(dir, dim) {
    const regs = region.listRegions(world.regionDir(dir, dim));
    return Promise.all(regs.map(async (g) => {
      const out = Buffer.alloc(1024);
      let fh;
      try {
        fh = await fsp.open(g.file, 'r');
        const head = Buffer.alloc(4096);
        const { bytesRead } = await fh.read(head, 0, 4096, 0);
        for (let i = 0; i < 1024 && i * 4 + 3 < bytesRead; i++) out[i] = head[i * 4 + 3];
      } catch {} finally { if (fh) await fh.close(); }
      return { rx: g.rx, rz: g.rz, sectors: out.toString('base64') };
    }));
  }

  // Forget a world (its Chunker session closed). Stops a run on it first.
  async release(dir) {
    const d = path.resolve(dir);
    if (this.job && path.resolve(this.job.state.sourceDir) === d) {
      if (this.job.state.status === 'running') {
        this.job.cancel();
        await new Promise((r) => this.job.once('end', r));
      }
      this.job = null;
    }
    this.allowed.delete(d);
    this.previews.delete(d);
  }

  isRunning(dir) {
    return !!(this.job && this.job.state.status === 'running' && (!dir || path.resolve(this.job.state.sourceDir) === path.resolve(dir)));
  }

  async stop() {
    if (this.job && this.job.state.status === 'running') {
      this.job.cancel();
      await new Promise((r) => this.job.once('end', r));
    }
    for (const res of this.clients) { try { res.end(); } catch {} }
    if (this.pool) this.pool.close();
    if (this.server) await new Promise((r) => this.server.close(() => r()));
    this.server = null;
  }

  // ------------------------------------------------------------ region rendering cache
  regionKey(dim, file, st) {
    return crypto.createHash('sha1').update(`${dim}|${file}|${st.size}|${Math.floor(st.mtimeMs)}|v3`).digest('hex');
  }
  remember(key, val) {
    this.mem.delete(key); this.mem.set(key, val);
    if (this.mem.size > 400) this.mem.delete(this.mem.keys().next().value);
  }
  async getRegion(dir, dim, rx, rz, priority = 10) {
    const file = path.join(world.regionDir(dir, dim), `r.${rx}.${rz}.mca`);
    const st = await fsp.stat(file);
    const key = this.regionKey(dim, file, st);
    if (this.mem.has(key)) return { key, ...this.mem.get(key) };
    const pngF = path.join(this.cache, key + '.png'), stF = path.join(this.cache, key + '.st');
    try {
      const [png, status] = await Promise.all([fsp.readFile(pngF), fsp.readFile(stF)]);
      this.remember(key, { png, status: new Uint8Array(status) });
      return { key, png, status: new Uint8Array(status) };
    } catch {}
    if (!this.inflight.has(key)) {
      this.inflight.set(key, this.pool.run('render', { file, rx, rz, dim }, priority).then(async (r) => {
        this.remember(key, { png: r.png, status: r.status });
        await Promise.all([fsp.writeFile(pngF, r.png), fsp.writeFile(stF, Buffer.from(r.status))]).catch(() => {});
        return r;
      }).finally(() => this.inflight.delete(key)));
    }
    const r = await this.inflight.get(key);
    return { key, png: r.png, status: r.status };
  }
  async statusFor(dir, dim, g) {
    const st = await fsp.stat(g.file);
    const key = this.regionKey(dim, g.file, st);
    if (this.mem.has(key)) return this.mem.get(key).status;
    try { return new Uint8Array(await fsp.readFile(path.join(this.cache, key + '.st'))); } catch {}
    return (await this.pool.run('status', { file: g.file, rx: g.rx, rz: g.rz }, 1)).status;
  }

  // ------------------------------------------------------------ events
  broadcast(obj) {
    const msg = `data: ${JSON.stringify(obj)}\n\n`;
    for (const res of this.clients) res.write(msg);
  }
  pushState() {
    if (this.stateTimer) return;
    this.stateTimer = setTimeout(() => { this.stateTimer = null; this.broadcast({ type: 'state', state: this.job ? this.job.state : null }); }, 150);
  }
  startWatch(dir, dim) {
    this.stopWatch();
    const seen = new Map();
    for (const g of region.listRegions(world.regionDir(dir, dim))) seen.set(`${g.rx},${g.rz}`, `${g.size}:${Math.floor(g.mtime)}`);
    let busy = false;
    const tick = async () => {
      if (busy) return; busy = true;
      try {
        const changed = region.listRegions(world.regionDir(dir, dim)).filter((g) => {
          const v = `${g.size}:${Math.floor(g.mtime)}`;
          if (seen.get(`${g.rx},${g.rz}`) === v) return false;
          seen.set(`${g.rx},${g.rz}`, v); return true;
        });
        await Promise.all(changed.map(async (g) => {
          try { const r = await this.getRegion(dir, dim, g.rx, g.rz, 5); this.broadcast({ type: 'region', dir, dim, rx: g.rx, rz: g.rz, v: r.key }); } catch {}
        }));
      } finally { busy = false; }
    };
    this.watch = { timer: setInterval(tick, 2500), tick };
  }
  stopWatch() { if (this.watch) { clearInterval(this.watch.timer); this.watch = null; } }

  startJob(params) {
    if (this.job && this.job.state.status === 'running') throw new Error('A run is already in progress.');
    const job = new Job(params, { dataDir: this.dataDir, pool: this.pool, statusFor: (d, dim, g) => this.statusFor(d, dim, g) });
    this.job = job;
    job.on('state', () => this.pushState());
    job.on('progress', () => this.broadcast({ type: 'progress', done: job.state.done, total: job.state.total, rate: job.state.rate, eta: job.state.eta }));
    job.on('log', (l) => { this.broadcast({ type: 'log', ...l }); if (l.level === 'error') this.logger.warn('Pregen: ' + l.line); });
    job.on('chunks', (c) => this.broadcast({ type: 'chunks', ...c }));
    job.on('tiles', (t) => this.broadcast({ type: 'tiles', tiles: t }));
    job.on('plan', (p) => this.broadcast({ type: 'plan', ...p }));
    job.on('output', (dir) => { this.broadcast({ type: 'output', dir }); this.startWatch(dir, params.dim); });
    job.on('regions-dirty', () => { if (this.watch) this.watch.tick(); });
    job.on('end', async () => {
      if (this.watch) { await this.watch.tick(); setTimeout(() => this.stopWatch(), 6000); }
      this.pushState();
    });
    job.run();
    this.pushState();
  }

  // ------------------------------------------------------------ http
  send(res, code, body, type = 'application/json', headers = {}) {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    res.writeHead(code, { 'Content-Type': type, 'Content-Length': buf.length, 'Cache-Control': 'no-store', ...headers });
    res.end(buf);
  }
  async readBody(req) {
    let s = '';
    for await (const c of req) { s += c; if (s.length > 1e6) throw new Error('body too large'); }
    return s ? JSON.parse(s) : {};
  }
  checkDir(dir) {
    const d = path.resolve(String(dir || ''));
    if (!this.allowed.has(d)) throw Object.assign(new Error('That world is not open in Chunker.'), { code: 403 });
    return d;
  }

  async handle(req, res) {
    const host = (req.headers.host || '').split(':')[0];
    if (host !== '127.0.0.1') return this.send(res, 403, { error: 'forbidden' });
    const u = new URL(req.url, 'http://127.0.0.1');
    const prefix = `/${this.token}/`;
    if (!u.pathname.startsWith(prefix)) return this.send(res, 404, { error: 'not found' });
    const p = '/' + u.pathname.slice(prefix.length);
    const q = Object.fromEntries(u.searchParams);
    try {
      if (p === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ type: 'hello', state: this.job ? this.job.state : null })}\n\n`);
        this.clients.add(res);
        const ka = setInterval(() => res.write(': ka\n\n'), 15000);
        req.on('close', () => { clearInterval(ka); this.clients.delete(res); });
        return;
      }
      if (p === '/api/worlds') return this.send(res, 200, { worlds: [] });
      if (p === '/api/pmap') return this.send(res, 200, await this.previewMap(this.checkDir(q.dir)));
      if (p === '/api/ptile') {
        const d = this.checkDir(q.dir), pdir = this.previews.get(d);
        const dim = String(q.dim || ''), rx = Number(q.rx), rz = Number(q.rz);
        if (!pdir || !/^[\w-]+:[\w-]+$/.test(dim) || !Number.isInteger(rx) || !Number.isInteger(rz)) return this.send(res, 404, { error: 'no tile' });
        try { return this.send(res, 200, await fsp.readFile(path.join(pdir, `${dim.replace(':', '_')}.${rx}.${rz}.png`)), 'image/png'); } catch { return this.send(res, 404, { error: 'no tile' }); }
      }
      if (p === '/api/world') {
        const d = this.checkDir(q.dir);
        if (world.isBedrock(d)) return this.send(res, 200, world.bedrockInfo(d));
        const info = world.worldInfo(d);
        info.locked = false; // Chunker's working copy is never open in Minecraft
        return this.send(res, 200, info);
      }
      if (p === '/api/icon') {
        try { return this.send(res, 200, await fsp.readFile(path.join(this.checkDir(q.dir), 'icon.png')), 'image/png'); } catch { return this.send(res, 404, { error: 'no icon' }); }
      }
      if (p === '/api/regions') {
        const regs = region.listRegions(world.regionDir(this.checkDir(q.dir), q.dim));
        return this.send(res, 200, { regions: regs.map((g) => ({ rx: g.rx, rz: g.rz, v: `${g.size}-${Math.floor(g.mtime)}` })), totalBytes: regs.reduce((a, g) => a + g.size, 0) });
      }
      if (p === '/api/sizes') {
        return this.send(res, 200, { regions: await this.chunkSizes(this.checkDir(q.dir), q.dim) });
      }
      if (p === '/api/region') {
        const r = await this.getRegion(this.checkDir(q.dir), q.dim, Number(q.rx), Number(q.rz), Number(q.pri) || 10);
        return this.send(res, 200, r.png, 'image/png', { 'X-Status': Buffer.from(r.status).toString('base64'), 'Access-Control-Expose-Headers': 'X-Status' });
      }
      if (p === '/api/job' && req.method === 'GET') return this.send(res, 200, { state: this.job ? this.job.state : null });
      if (p === '/api/job/start' && req.method === 'POST') {
        const b = await this.readBody(req);
        const params = {
          worldDir: this.checkDir(b.worldDir), dim: String(b.dim || 'minecraft:overworld'),
          x: Math.round(Number(b.x) || 0), z: Math.round(Number(b.z) || 0),
          radius: Math.max(16, Math.min(30000, Math.round(Number(b.radius) || 1000))),
          shape: b.shape === 'circle' ? 'circle' : 'square',
          mode: 'inplace', copyName: '', copyLevelName: null, // Chunker already works on a copy
          trim: !!b.trim, eula: b.eula === true, memoryGB: Number(b.memoryGB) || 4, parallel: Number(b.parallel) || 4,
        };
        this.startJob(params);
        return this.send(res, 200, { ok: true, state: this.job.state });
      }
      if (p === '/api/job/cancel' && req.method === 'POST') { if (this.job) this.job.cancel(); return this.send(res, 200, { ok: true }); }
      if (p === '/api/job/clear' && req.method === 'POST') {
        if (this.job && this.job.state.status !== 'running') this.job = null;
        this.pushState();
        return this.send(res, 200, { ok: true });
      }

      // static UI files
      const rel = p === '/' ? 'index.html' : decodeURIComponent(p).replace(/^\/+/, '');
      const f = path.normalize(path.join(PUBLIC, rel));
      if (!f.startsWith(PUBLIC + path.sep)) return this.send(res, 403, { error: 'forbidden' });
      try { return this.send(res, 200, await fsp.readFile(f), MIME[path.extname(f)] || 'application/octet-stream'); } catch { return this.send(res, 404, { error: 'not found' }); }
    } catch (err) {
      return this.send(res, err.code === 403 ? 403 : 500, { error: err.message || String(err) });
    }
  }
}

module.exports = { PregenServer };
