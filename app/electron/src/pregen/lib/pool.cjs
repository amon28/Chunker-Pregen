'use strict';
// Worker pool for region rendering / status scans, with a simple priority queue.
const { Worker } = require('worker_threads');
const os = require('os');
const path = require('path');

class Pool {
  constructor(size) {
    this.size = size || Math.max(2, Math.min(12, os.cpus().length - 2));
    this.workers = [];
    this.idle = [];
    this.queue = [];
    this.pending = new Map();
    this.seq = 0;
    for (let i = 0; i < this.size; i++) this._spawn();
  }
  _spawn() {
    // In the packaged app the worker file is unpacked next to app.asar (worker threads can't load from it)
    const w = new Worker(path.join(__dirname, 'render-worker.cjs').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep));
    w.on('message', (m) => {
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      w.busy = null;
      this.idle.push(w);
      this._pump();
      if (!p) return;
      if (m.error) p.reject(new Error(m.error));
      else p.resolve({ png: m.png ? Buffer.from(m.png) : null, status: m.status });
    });
    w.on('error', (err) => {
      const id = w.busy;
      if (id != null && this.pending.has(id)) { this.pending.get(id).reject(err); this.pending.delete(id); }
      this.workers = this.workers.filter((x) => x !== w);
      this.idle = this.idle.filter((x) => x !== w);
      this._spawn();
      this._pump();
    });
    this.workers.push(w);
    this.idle.push(w);
  }
  // kind: 'render' | 'status'; priority: lower runs first
  run(kind, task, priority = 10) {
    return new Promise((resolve, reject) => {
      const id = ++this.seq;
      this.queue.push({ id, priority, msg: { id, kind, ...task }, resolve, reject });
      this.queue.sort((a, b) => a.priority - b.priority || a.id - b.id);
      this._pump();
    });
  }
  _pump() {
    while (this.idle.length && this.queue.length) {
      const w = this.idle.shift();
      const t = this.queue.shift();
      this.pending.set(t.id, t);
      w.busy = t.id;
      w.postMessage(t.msg);
    }
  }
  get load() { return this.queue.length + this.pending.size; }
  close() { for (const w of this.workers) w.terminate(); }
}

module.exports = { Pool };
