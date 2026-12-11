'use strict';
// One pre-generation run: copy (optional) -> server jar -> snapshot -> vanilla server force-loads
// 16x16-chunk tiles until every needed chunk reports loaded -> save & stop -> restore -> trim.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const net = require('net');
const readline = require('readline');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const world = require('./world.cjs');
const runtime = require('./runtime.cjs');
const region = require('./region.cjs');

const TILE = 16;
const CHUNK_DIRS = new Set(['region', 'entities', 'poi']);
const PHASES = [
  ['prepare', 'Check world'],
  ['copy', 'Copy world'],
  ['server', 'Get server & Java'],
  ['scan', 'Find missing chunks'],
  ['start', 'Start server'],
  ['generate', 'Generate chunks'],
  ['stop', 'Save & stop server'],
  ['finish', 'Restore & clean up'],
];

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    s.on('error', reject);
  });
}

async function walkFiles(root, rel = '', out = []) {
  let ents = [];
  try { ents = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const r = path.join(rel, e.name);
    if (e.isDirectory()) { if (!CHUNK_DIRS.has(e.name)) await walkFiles(root, r, out); }
    else if (e.name !== 'session.lock') out.push(r);
  }
  return out;
}

class Job extends EventEmitter {
  constructor(params, ctx) {
    super();
    this.p = params;
    this.ctx = ctx; // { dataDir, pool, statusFor(dir, dim, reg) }
    this.state = {
      status: 'running', phase: 'prepare', error: null, result: null,
      phases: PHASES.map(([id, label]) => ({ id, label, state: 'pending', detail: '' })),
      done: 0, total: 0, rate: 0, eta: null, startedAt: Date.now(), genStartedAt: null, finishedAt: null,
      params: { ...params }, sourceDir: params.worldDir, outputDir: null, dim: params.dim,
      activeTiles: [],
    };
    this.cancelled = false;
    this.proc = null;
    this.logTail = [];
  }

  // ---- helpers ----
  log(line, level = 'info') {
    this.logTail.push(line); if (this.logTail.length > 60) this.logTail.shift();
    this.emit('log', { line, level, t: Date.now() });
  }
  setPhase(id, state = 'active', detail) {
    const ph = this.state.phases.find((x) => x.id === id);
    if (state === 'active') {
      for (const x of this.state.phases) if (x.state === 'active' && x.id !== id) x.state = 'done';
      this.state.phase = id;
    }
    ph.state = state;
    if (detail !== undefined) ph.detail = detail;
    this.emit('state');
  }
  detail(id, text) { const ph = this.state.phases.find((x) => x.id === id); ph.detail = text; this.emit('state'); }
  checkCancel() { if (this.cancelled) throw Object.assign(new Error('Cancelled'), { cancelled: true }); }
  cancel() {
    if (this.cancelled || this.state.status !== 'running') return;
    this.cancelled = true;
    this.log('Cancel requested: saving and stopping cleanly…', 'warn');
    this.emit('state');
  }

  // ---- main ----
  async run() {
    const p = this.p;
    let snapshot = null, outDir = null;
    try {
      // 1. prepare
      this.setPhase('prepare');
      const info = world.worldInfo(p.worldDir);
      if (!info.version) throw new Error('Could not read the world version from level.dat');
      if (world.isLocked(p.worldDir)) throw new Error('This world is open in Minecraft. Close it (or quit to the title screen) and try again.');
      if (!p.eula) throw new Error('The Minecraft EULA must be accepted to run the server.');
      this.version = info.version;
      this.log(`World "${info.name}" (${info.version}), ${world.dimLabel(p.dim)}, center ${p.x}, ${p.z}, radius ${p.radius} (${p.shape})`);

      // 2. copy
      if (p.mode === 'copy') {
        this.setPhase('copy');
        const name = (p.copyName || '').trim().replace(/[<>:"/\\|?*]/g, '_');
        if (!name) throw new Error('Enter a folder name for the new world.');
        outDir = path.join(path.dirname(p.worldDir), name);
        if (path.resolve(outDir) === path.resolve(p.worldDir)) throw new Error('The new world needs a different folder name.');
        if (fs.existsSync(outDir)) throw new Error(`A world folder named "${name}" already exists. Pick another name.`);
        this.log(`Copying world to "${name}"…`);
        await fsp.cp(p.worldDir, outDir, { recursive: true, preserveTimestamps: true, filter: (src) => path.basename(src) !== 'session.lock' });
        this.detail('copy', name);
      } else {
        outDir = p.worldDir;
        this.setPhase('copy', 'skipped', 'editing in place');
      }
      this.state.outputDir = outDir;
      this.emit('output', outDir);
      this.checkCancel();

      // 3. server jar + java
      this.setPhase('server');
      const jar = await runtime.ensureServerJar(info.version, this.ctx.dataDir, (got, total) => {
        this.detail('server', total ? `downloading server ${Math.round((got / total) * 100)}%` : `downloading ${(got / 1e6).toFixed(1)} MB`);
      });
      const pick = runtime.pickJava(jar.javaMajor);
      if (!pick.java) throw new Error(`Minecraft ${info.version} needs Java ${jar.javaMajor} or newer, and none was found. Install a JDK (for example Eclipse Temurin ${jar.javaMajor}) and try again.`);
      this.java = pick.java;
      this.detail('server', `${info.version} server, Java ${pick.java.major}`);
      this.log(`Server ${info.version} ${jar.cached ? '(cached)' : '(downloaded)'}; Java ${pick.java.major} at ${pick.java.home}`);
      this.checkCancel();

      // 4. scan
      this.setPhase('scan');
      const need = await this.computeNeeded(outDir);
      this.state.total = need.total;
      this.tiles = need.tiles;
      this.detail('scan', `${need.total.toLocaleString()} to generate, ${need.already.toLocaleString()} already done`);
      this.log(`${need.inArea.toLocaleString()} chunks in area; ${need.already.toLocaleString()} already generated; ${need.total.toLocaleString()} to generate in ${need.tiles.length} batches`);
      this.emit('plan', { dim: p.dim, pending: need.pendingList });
      if (!need.total) {
        for (const id of ['start', 'generate', 'stop']) this.setPhase(id, 'skipped');
        this.setPhase('finish');
        await this.finish(outDir, null);
        return this.complete(outDir, 0);
      }
      this.checkCancel();

      // snapshot non-chunk files so the server can't change time, weather, gamerules etc.
      snapshot = await this.takeSnapshot(outDir);

      // 5. start server
      this.setPhase('start');
      await this.startServer(outDir, jar.jar);
      this.checkCancel();

      // 6. generate
      this.setPhase('generate');
      await this.generate();

      // 7. stop
      this.setPhase('stop');
      await this.stopServer();

      // 8. finish
      this.setPhase('finish');
      await this.restoreSnapshot(outDir, snapshot);
      snapshot = null;
      await this.finish(outDir, true);
      if (this.cancelled) return this.end('cancelled', outDir);
      return this.complete(outDir, this.state.done);
    } catch (err) {
      const cancelled = err && err.cancelled;
      if (!cancelled) this.log('Error: ' + (err && err.message || err), 'error');
      try { if (this.proc) await this.stopServer(); } catch (e) { this.log('Stop failed: ' + e.message, 'error'); }
      try { if (snapshot && outDir) await this.restoreSnapshot(outDir, snapshot); } catch (e) { this.log('Restore failed: ' + e.message, 'error'); }
      if (cancelled) return this.end('cancelled', outDir);
      this.state.error = err && err.message || String(err);
      return this.end('error', outDir);
    }
  }

  complete(outDir, generated) {
    const secs = (Date.now() - this.state.startedAt) / 1000;
    this.state.result = { generated, seconds: secs, outputDir: outDir, mode: this.p.mode, trimmed: this.trimmed || 0 };
    this.log(`Done: ${generated.toLocaleString()} chunks generated in ${(secs / 60).toFixed(1)} min.`, 'success');
    return this.end('done', outDir);
  }
  end(status, outDir) {
    this.state.status = status;
    this.state.finishedAt = Date.now();
    this.state.activeTiles = [];
    for (const ph of this.state.phases) if (ph.state === 'active') ph.state = status === 'done' ? 'done' : status === 'error' ? 'failed' : 'done';
    if (status === 'cancelled') {
      this.state.result = { generated: this.state.done, seconds: (Date.now() - this.state.startedAt) / 1000, outputDir: outDir, mode: this.p.mode, cancelled: true };
      this.log('Stopped. Chunks generated so far are kept; run again to continue.', 'warn');
    }
    this.emit('state');
    this.emit('end', status);
  }

  // ---- planning ----
  inArea(cx, cz) {
    const { x, z, radius, shape } = this.p;
    if (shape !== 'circle') return true;
    const dx = cx * 16 + 8 - x, dz = cz * 16 + 8 - z;
    return dx * dx + dz * dz <= (radius + 8) * (radius + 8);
  }
  async computeNeeded(dir) {
    const { x, z, radius, dim } = this.p;
    const c0x = Math.floor(x / 16), c0z = Math.floor(z / 16), r = Math.ceil(radius / 16);
    const xmin = c0x - r, xmax = c0x + r, zmin = c0z - r, zmax = c0z + r;
    const rdir = world.regionDir(dir, dim);
    const regs = new Map(region.listRegions(rdir).map((g) => [`${g.rx},${g.rz}`, g]));
    const status = new Map();
    const want = [];
    for (let rx = Math.floor(xmin / 32); rx <= Math.floor(xmax / 32); rx++)
      for (let rz = Math.floor(zmin / 32); rz <= Math.floor(zmax / 32); rz++) { const g = regs.get(`${rx},${rz}`); if (g) want.push(g); }
    let n = 0;
    await Promise.all(want.map(async (g) => {
      status.set(`${g.rx},${g.rz}`, await this.ctx.statusFor(dir, dim, g));
      this.detail('scan', `reading regions ${++n}/${want.length}`);
    }));
    let inArea = 0, already = 0;
    const tiles = [];
    const pendingList = [];
    for (let tx = xmin; tx <= xmax; tx += TILE) {
      for (let tz = zmin; tz <= zmax; tz += TILE) {
        const x2 = Math.min(tx + TILE - 1, xmax), z2 = Math.min(tz + TILE - 1, zmax);
        const chunks = [];
        for (let cx = tx; cx <= x2; cx++) for (let cz = tz; cz <= z2; cz++) {
          if (!this.inArea(cx, cz)) continue;
          inArea++;
          const st = status.get(`${Math.floor(cx / 32)},${Math.floor(cz / 32)}`);
          if (st && st[(cx & 31) + (cz & 31) * 32] === 2) { already++; continue; }
          chunks.push([cx, cz]);
          pendingList.push(cx, cz);
        }
        if (chunks.length) tiles.push({ rect: [tx, tz, x2, z2], chunks });
      }
    }
    tiles.sort((a, b) => ((a.rect[0] + a.rect[2]) / 2 - c0x) ** 2 + ((a.rect[1] + a.rect[3]) / 2 - c0z) ** 2 - (((b.rect[0] + b.rect[2]) / 2 - c0x) ** 2 + ((b.rect[1] + b.rect[3]) / 2 - c0z) ** 2));
    return { tiles, total: inArea - already, inArea, already, pendingList };
  }

  // ---- snapshot of non-chunk files ----
  async takeSnapshot(dir) {
    const files = await walkFiles(dir);
    const snap = new Map();
    for (const rel of files) { try { snap.set(rel, await fsp.readFile(path.join(dir, rel))); } catch {} }
    this.log(`Saved ${snap.size} world files (level.dat, data) to restore after the run`);
    return snap;
  }
  async restoreSnapshot(dir, snap) {
    const now = await walkFiles(dir);
    let restored = 0, removed = 0;
    for (const rel of now) {
      const f = path.join(dir, rel);
      if (snap.has(rel)) {
        let cur = null; try { cur = await fsp.readFile(f); } catch {}
        if (!cur || !cur.equals(snap.get(rel))) { await fsp.writeFile(f, snap.get(rel)); restored++; }
      } else if (rel.split(path.sep).includes('data')) { await fsp.rm(f, { force: true }); removed++; }
    }
    for (const [rel, buf] of snap) {
      const f = path.join(dir, rel);
      if (!fs.existsSync(f)) { await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f, buf); restored++; }
    }
    this.log(`Restored ${restored} world file(s) the server touched${removed ? `, removed ${removed} it created` : ''}`);
  }

  // ---- server process ----
  async startServer(dir, jar) {
    const runDir = path.join(this.ctx.dataDir, 'run');
    await fsp.rm(runDir, { recursive: true, force: true });
    await fsp.mkdir(runDir, { recursive: true });
    await fsp.writeFile(path.join(runDir, 'eula.txt'), `#Accepted by the user in Chunk Pregen (https://aka.ms/MinecraftEULA)\neula=true\n`);
    const port = await freePort();
    const props = {
      'server-ip': '127.0.0.1', 'server-port': port, 'online-mode': 'true', 'white-list': 'true', 'enforce-whitelist': 'true',
      'max-players': '1', 'spawn-protection': '0', 'view-distance': '4', 'simulation-distance': '4', 'sync-chunk-writes': 'false',
      'max-tick-time': '-1', 'pause-when-empty-seconds': '0', 'enable-rcon': 'false', 'enable-query': 'false', 'enable-status': 'false',
      'motd': 'Chunk Pregen', 'level-name': path.basename(dir),
    };
    await fsp.writeFile(path.join(runDir, 'server.properties'), Object.entries(props).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
    const mem = Math.max(1, Math.min(64, Number(this.p.memoryGB) || 4));
    const args = [`-Xms${Math.min(2, mem)}G`, `-Xmx${mem}G`, '-jar', jar, '--universe', path.dirname(dir), '--world', path.basename(dir), '--nogui'];
    this.log(`Starting server: java ${args.join(' ')}`);
    const proc = spawn(this.java.exe, args, { cwd: runDir, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.proc = proc;
    this.exited = new Promise((res) => proc.on('exit', (code) => { this.proc = null; res(code); }));
    this.waiters = [];
    this.testQueue = [];
    const onLine = (line) => this.onServerLine(line);
    readline.createInterface({ input: proc.stdout }).on('line', onLine);
    readline.createInterface({ input: proc.stderr }).on('line', onLine);
    proc.on('error', (e) => this.log('Server process error: ' + e.message, 'error'));
    const ready = this.waitFor((l) => /Done \(/.test(l), 10 * 60e3);
    const code = await Promise.race([ready.then(() => 'ready'), this.exited.then((c) => ({ exit: c }))]);
    if (code !== 'ready') throw new Error(`The server stopped while starting (exit code ${code.exit}).\n` + this.logTail.slice(-12).join('\n'));
    this.log('Server ready');
  }

  onServerLine(line) {
    if (/Test passed/.test(line)) { const t = this.testQueue.shift(); if (t) t(true); return; }
    if (/Test failed/.test(line)) { const t = this.testQueue.shift(); if (t) t(false); return; }
    if (/Unknown or incomplete command|Incorrect argument for command/.test(line) && this.testQueue.length) { const t = this.testQueue.shift(); if (t) t(false); this.log(line, 'warn'); return; }
    for (const w of [...this.waiters]) if (w.pred(line)) { this.waiters.splice(this.waiters.indexOf(w), 1); w.resolve(line); }
    if (/(Un)?[Mm]arked \d+ chunks?/.test(line)) return; // forceload chatter
    const level = /ERROR|Exception/.test(line) ? 'error' : /WARN/.test(line) ? 'warn' : 'server';
    if (/Can't keep up/.test(line)) return;
    this.log(line.replace(/^\[[\d:]+\] /, ''), level);
  }
  waitFor(pred, timeout) {
    return new Promise((resolve, reject) => {
      const w = { pred, resolve };
      this.waiters.push(w);
      if (timeout) setTimeout(() => { const i = this.waiters.indexOf(w); if (i >= 0) { this.waiters.splice(i, 1); reject(new Error('Timed out waiting for the server')); } }, timeout);
    });
  }
  send(cmd) { if (this.proc) this.proc.stdin.write(cmd + '\n'); }

  // Returns array of booleans (chunk loaded = fully generated) in the same order.
  checkLoaded(chunks) {
    const dim = this.p.dim;
    const ps = chunks.map(() => new Promise((res) => this.testQueue.push(res)));
    let block = '';
    for (const [cx, cz] of chunks) block += `execute in ${dim} if loaded ${cx * 16 + 8} 0 ${cz * 16 + 8}\n`;
    if (this.proc) this.proc.stdin.write(block);
    return Promise.race([
      Promise.all(ps),
      new Promise((_, rej) => setTimeout(() => rej(new Error('The server stopped answering')), 180e3)),
      this.exited.then((c) => { throw new Error(`The server exited unexpectedly (code ${c}).\n` + this.logTail.slice(-12).join('\n')); }),
    ]);
  }

  async generate() {
    const dim = this.p.dim;
    const windowSize = Math.max(1, Math.min(16, Number(this.p.parallel) || 4));
    const tiles = this.tiles.slice();
    const active = [];
    const t0 = Date.now();
    this.state.genStartedAt = t0;
    let lastSave = Date.now(), lastEmit = 0;
    const rateWin = [];
    const fl = (verb, r) => this.send(`execute in ${dim} run forceload ${verb} ${r[0] * 16} ${r[1] * 16} ${r[2] * 16 + 15} ${r[3] * 16 + 15}`);
    while ((tiles.length || active.length) && !this.cancelled) {
      while (tiles.length && active.length < windowSize) {
        const t = tiles.shift();
        t.left = t.chunks.slice();
        fl('add', t.rect);
        active.push(t);
      }
      this.state.activeTiles = active.map((t) => t.rect);
      this.emit('tiles', this.state.activeTiles);
      await new Promise((r) => setTimeout(r, 700));
      const batch = [];
      for (const t of active) for (const c of t.left) batch.push(c);
      const res = await this.checkLoaded(batch);
      const doneNow = [];
      let k = 0;
      for (const t of active) {
        const left = [];
        for (const c of t.left) { if (res[k++]) doneNow.push(c[0], c[1]); else left.push(c); }
        t.left = left;
      }
      for (let i = active.length - 1; i >= 0; i--) if (!active[i].left.length) { fl('remove', active[i].rect); active.splice(i, 1); }
      if (doneNow.length) { this.state.done += doneNow.length / 2; this.emit('chunks', { dim, list: doneNow }); }
      const now = Date.now();
      rateWin.push([now, this.state.done]); while (rateWin.length > 2 && now - rateWin[0][0] > 15000) rateWin.shift();
      const [ta, da] = rateWin[0];
      this.state.rate = now > ta ? ((this.state.done - da) * 1000) / (now - ta) : 0;
      const left = this.state.total - this.state.done;
      this.state.eta = this.state.rate > 0 ? left / this.state.rate : null;
      if (now - lastEmit > 400) { this.emit('progress'); lastEmit = now; }
      if (now - lastSave > 12000) { this.send('save-all'); lastSave = now; }
    }
    this.state.activeTiles = [];
    this.emit('tiles', []);
    this.emit('progress');
  }

  async stopServer() {
    if (!this.proc) return;
    const dim = this.p.dim;
    this.send(`execute in ${dim} run forceload remove all`);
    const saved = this.waitFor((l) => /Saved the game/.test(l), 10 * 60e3).catch(() => null);
    this.send('save-all flush');
    await Promise.race([saved, this.exited]);
    this.send('stop');
    const code = await Promise.race([this.exited, new Promise((r) => setTimeout(() => r('timeout'), 5 * 60e3))]);
    if (code === 'timeout' && this.proc) { this.log('Server did not stop in time; forcing it to close', 'warn'); this.proc.kill(); await this.exited; }
    else this.log(`Server stopped (exit code ${code})`);
  }

  async finish(dir, ranServer) {
    if (this.p.trim) {
      const rdir = world.regionDir(dir, this.p.dim);
      let removed = 0;
      for (const g of region.listRegions(rdir)) removed += region.trimPartial(g.file, g.rx, g.rz).removed;
      this.trimmed = removed;
      this.log(`Removed ${removed.toLocaleString()} half-generated edge chunk(s)`);
    }
    if (this.p.mode === 'copy' && this.p.copyLevelName) {
      try { world.setLevelName(dir, this.p.copyLevelName); this.log(`Named the new world "${this.p.copyLevelName}"`); } catch (e) { this.log('Could not rename world: ' + e.message, 'warn'); }
    }
    this.emit('regions-dirty');
  }
}

module.exports = { Job, PHASES };
