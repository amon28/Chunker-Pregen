'use strict';
/* Chunk Pregen UI */
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n == null || Number.isNaN(n) ? '-' : Math.round(n).toLocaleString());
const fmtDur = (s) => {
  if (s == null || !isFinite(s)) return '-';
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${m}:${String(ss).padStart(2, '0')}`;
};
const fmtBytes = (b) => (b < 1e6 ? `${Math.round(b / 1e3)} KB` : b < 1e9 ? `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB` : `${(b / 1e9).toFixed(2)} GB`);
// Served by the Chunker app under a token path; "embed" mode works on the world Chunker opened.
const BASE = location.pathname.replace(/[^/]*$/, '');
const URLP = new URLSearchParams(location.search);
const EMBED = URLP.get('embed') === '1';
const EMBED_DIR = URLP.get('dir');
function notifyParent(status) {
  if (EMBED && window.parent !== window) window.parent.postMessage({ source: 'chunk-pregen', status }, '*');
}const qs = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
const PLAYER_COLORS = ['#ffcf5c', '#ff7eb6', '#7fd6ff', '#b69cff', '#ff9d5c', '#9cffb0'];

const S = {
  worlds: [], world: null, dir: null, mapDir: null, dim: 'minecraft:overworld',
  center: { x: 0, z: 0 }, radius: 1000, shape: 'square', mode: 'copy', trim: true, eula: false, memory: 4, parallel: 4,
  regions: new Map(), totalBytes: 0, fullChunks: 0, loading: 0, loadTotal: 0,
  view: { x: 0, z: 0, scale: 0.25 }, grid: false, hover: null,
  job: null, run: null, // run: {params, bbox, overlay, ctx, flashes, tiles}
  rate: Number(localStorage.getItem('cp.rate')) || 220,
};

// ===================================================================== API
async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
function toast(msg, kind) {
  const t = $('toast');
  t.textContent = msg; t.className = 'toast' + (kind ? ' ' + kind : ''); t.hidden = false;
  clearTimeout(toast.tm); toast.tm = setTimeout(() => (t.hidden = true), 5200);
}

// ===================================================================== worlds
async function openWorldModal() {
  $('worldModal').hidden = false;
  const list = $('worldList');
  list.innerHTML = '<div class="none">Looking for worlds…</div>';
  try {
    S.worlds = (await api(BASE + 'api/worlds')).worlds;
    list.innerHTML = '';
    if (!S.worlds.length) list.innerHTML = '<div class="none">No worlds found in your Minecraft saves. Use "Browse for a folder…".</div>';
    for (const w of S.worlds) {
      const b = document.createElement('button');
      b.className = 'world-item';
      const when = w.lastPlayed ? new Date(w.lastPlayed).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
      b.innerHTML = `<span class="world-icon">${w.hasIcon ? `<img src="${BASE}api/icon?${qs({ dir: w.dir })}">` : ''}</span>
        <span class="meta"><b></b><small></small></span><span class="ver"></span>`;
      b.querySelector('b').textContent = w.name;
      b.querySelector('small').textContent = `${w.folder}${when ? ' · ' + when : ''}${w.source !== 'Minecraft' ? ' · ' + w.source : ''}`;
      b.querySelector('.ver').textContent = w.version;
      b.onclick = () => { $('worldModal').hidden = true; selectWorld(w.dir); };
      list.appendChild(b);
    }
  } catch (e) { list.innerHTML = `<div class="none">${e.message}</div>`; }
}

async function selectWorld(dir, keepParams) {
  let info;
  try { info = await api(BASE + 'api/world?' + qs({ dir })); } catch (e) { return toast(e.message); }
  S.world = info; S.dir = dir; S.mapDir = dir;
  if (!S.worlds.length) { try { S.worlds = (await api(BASE + 'api/worlds')).worlds; } catch {} }
  $('empty').hidden = true;
  $('worldName').textContent = info.name;
  $('worldMeta').textContent = `${info.version} · ${info.folder}`;
  const icon = $('worldIcon');
  if (info.hasIcon) icon.src = BASE + 'api/icon?' + qs({ dir, t: Date.now() }); else icon.removeAttribute('src');
  $('lockWarn').hidden = !info.locked;

  // dimensions
  const seg = $('dimSeg'); seg.innerHTML = '';
  for (const d of info.dimensions) {
    const b = document.createElement('button');
    b.dataset.v = d.id;
    b.innerHTML = `${d.label}${d.regions ? '' : ' <small>new</small>'}`;
    b.title = d.regions ? `${d.regions} region files` : 'Not generated yet';
    b.onclick = () => { if (!S.run) setDim(d.id, true); };
    seg.appendChild(b);
  }
  if (!keepParams) {
    S.dim = 'minecraft:overworld';
    const p = info.players.find((x) => x.dim === S.dim);
    const c = p || (info.spawn && info.spawn.dim === S.dim ? info.spawn : null) || { x: 0, z: 0 };
    S.center = { x: c.x, z: c.z };
    $('copyName').value = uniqueFolder(info.folder + '-pregen', info.parent);
  }
  await setDim(S.dim, !keepParams);
}

function uniqueFolder(base, parent) {
  const taken = new Set(S.worlds.filter((w) => w.dir.startsWith(parent)).map((w) => w.folder.toLowerCase()));
  let n = base, i = 2;
  while (taken.has(n.toLowerCase())) n = `${base}-${i++}`;
  return n;
}

async function setDim(dim, fit) {
  S.dim = dim;
  for (const b of $('dimSeg').children) b.classList.toggle('on', b.dataset.v === dim);
  renderCenterChips();
  syncInputs();
  await loadRegions(fit);
}

// ===================================================================== regions / map data
let loadGen = 0;
async function loadRegions(fit) {
  const gen = ++loadGen;
  S.regions = new Map(); S.totalBytes = 0; S.fullChunks = 0;
  if (fit) fitTarget();
  draw();
  let list;
  try { list = await api(BASE + 'api/regions?' + qs({ dir: S.mapDir, dim: S.dim })); } catch (e) { return toast(e.message); }
  if (gen !== loadGen) return;
  S.totalBytes = list.totalBytes;
  for (const r of list.regions) S.regions.set(`${r.rx},${r.rz}`, { rx: r.rx, rz: r.rz, v: r.v, img: null, status: null });
  S.loadTotal = list.regions.length; S.loading = 0;
  updateLoading();
  // nearest to the view first
  const order = [...S.regions.values()].sort((a, b) => dist2(a) - dist2(b));
  let i = 0;
  const worker = async () => {
    while (i < order.length && gen === loadGen) {
      const r = order[i++];
      await fetchRegion(r, gen);
      S.loading++;
      updateLoading();
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (gen === loadGen) { recomputeStats(); }
}
const dist2 = (r) => ((r.rx + 0.5) * 512 - S.view.x) ** 2 + ((r.rz + 0.5) * 512 - S.view.z) ** 2;

async function fetchRegion(r, gen, pri) {
  try {
    const res = await fetch(BASE + 'api/region?' + qs({ dir: S.mapDir, dim: S.dim, rx: r.rx, rz: r.rz, v: r.v, pri: pri || 10 }));
    if (!res.ok) return;
    const st = res.headers.get('X-Status');
    const blob = await res.blob();
    const img = await createImageBitmap(blob);
    if (gen != null && gen !== loadGen) return;
    if (r.status) for (const s of r.status) if (s === 2) S.fullChunks--;
    r.img = img;
    if (st) { const bin = atob(st); r.status = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) r.status[k] = bin.charCodeAt(k); }
    if (r.status) for (const s of r.status) if (s === 2) S.fullChunks++;
    if (S.run) clearRegionOverlay(r);
    scheduleStats();
    draw();
  } catch {}
}
function updateLoading() {
  const busy = S.loading < S.loadTotal;
  $('mapLoading').hidden = !busy;
  $('mapLoadingText').textContent = `Mapping world… ${S.loading}/${S.loadTotal} regions`;
}
function chunkStatus(cx, cz) {
  const r = S.regions.get(`${Math.floor(cx / 32)},${Math.floor(cz / 32)}`);
  if (!r) return 0;
  if (!r.status) return -1; // unknown yet
  return r.status[(cx & 31) + (cz & 31) * 32];
}

// ===================================================================== target area & stats
function target() {
  const c0x = Math.floor(S.center.x / 16), c0z = Math.floor(S.center.z / 16), r = Math.ceil(S.radius / 16);
  return { c0x, c0z, r, xmin: c0x - r, xmax: c0x + r, zmin: c0z - r, zmax: c0z + r };
}
function inArea(cx, cz, t, shape, cxb, czb, radius) {
  if (shape !== 'circle') return true;
  const dx = cx * 16 + 8 - cxb, dz = cz * 16 + 8 - czb;
  return dx * dx + dz * dz <= (radius + 8) * (radius + 8);
}

let statsTimer = null;
function scheduleStats() { clearTimeout(statsTimer); statsTimer = setTimeout(recomputeStats, 120); }

// Idle preview overlay: one pixel per chunk over the target bounding box.
const preview = { canvas: document.createElement('canvas'), t: null, ok: false };
function recomputeStats() {
  if (!S.world) return;
  const t = target();
  const side = 2 * t.r + 1;
  let inA = 0, done = 0, unknown = 0;
  const drawOv = !S.run && side <= 3000;
  let img = null, ctx = null;
  if (drawOv) {
    preview.canvas.width = side; preview.canvas.height = side;
    ctx = preview.canvas.getContext('2d');
    img = ctx.createImageData(side, side);
  }
  const d = img && img.data;
  for (let cz = t.zmin; cz <= t.zmax; cz++) {
    for (let cx = t.xmin; cx <= t.xmax; cx++) {
      if (!inArea(cx, cz, t, S.shape, S.center.x, S.center.z, S.radius)) continue;
      inA++;
      const st = chunkStatus(cx, cz);
      if (st === 2) { done++; continue; }
      if (st === -1) unknown++;
      if (d) { const p = ((cz - t.zmin) * side + (cx - t.xmin)) * 4; d[p] = 79; d[p + 1] = 179; d[p + 2] = 255; d[p + 3] = 70; }
    }
  }
  if (drawOv) { ctx.putImageData(img, 0, 0); preview.t = t; preview.ok = true; } else preview.ok = false;
  const todo = inA - done;
  const areaB = 2 * S.radius;
  $('stArea').textContent = S.shape === 'circle' ? `⌀ ${fmt(areaB)}` : `${fmt(areaB)} × ${fmt(areaB)}`;
  $('stChunks').textContent = fmt(inA);
  $('stDone').textContent = inA ? `${fmt(done)} (${Math.round((done / inA) * 100)}%)` : '0';
  $('stTodo').textContent = fmt(todo) + (unknown ? '…' : '');
  $('stTime').textContent = todo ? '~' + fmtDur(todo / S.rate + 25) : '-';
  const avg = S.fullChunks > 50 ? S.totalBytes / S.fullChunks : 9000;
  $('stDisk').textContent = todo ? '~' + fmtBytes(todo * avg) : '-';
  S.todo = todo;
  validate();
  draw();
}

// ===================================================================== inputs
const rMin = 64, rMax = 20000;
const sliderToRadius = (v) => { const r = rMin * Math.pow(rMax / rMin, v / 1000); return r < 1000 ? Math.round(r / 16) * 16 : Math.round(r / 100) * 100; };
const radiusToSlider = (r) => Math.round((Math.log(Math.max(rMin, r) / rMin) / Math.log(rMax / rMin)) * 1000);
function syncInputs() {
  $('cx').value = S.center.x; $('cz').value = S.center.z;
  $('radiusInput').value = S.radius;
  const sv = radiusToSlider(S.radius);
  $('radiusRange').value = sv;
  $('radiusRange').style.setProperty('--fill', sv / 10 + '%');
  for (const b of $('radiusChips').children) b.classList.toggle('on', Number(b.dataset.r) === S.radius);
  for (const b of $('shapeSeg').children) b.classList.toggle('on', b.dataset.v === S.shape);
  for (const b of $('centerChips').children) b.classList.toggle('on', b.dataset.x == S.center.x && b.dataset.z == S.center.z);
  $('memVal').textContent = S.memory + ' GB';
  $('mem').style.setProperty('--fill', ((S.memory - 2) / 14) * 100 + '%');
}
function setCenter(x, z) { if (S.run) return; S.center = { x: Math.round(x), z: Math.round(z) }; syncInputs(); scheduleStats(); draw(); }
function setRadius(r) { if (S.run) return; S.radius = Math.max(16, Math.min(30000, Math.round(r) || 16)); syncInputs(); scheduleStats(); draw(); }

function renderCenterChips() {
  const box = $('centerChips'); box.innerHTML = '';
  if (!S.world) return;
  const add = (label, x, z, color, title) => {
    const b = document.createElement('button');
    b.dataset.x = x; b.dataset.z = z; b.title = title || `${x}, ${z}`;
    b.innerHTML = `${color ? `<span class="dot" style="background:${color}"></span>` : ''}<span></span><small>${x}, ${z}</small>`;
    b.children[color ? 1 : 0].textContent = label;
    b.onclick = () => { setCenter(x, z); flyTo(x, z); };
    box.appendChild(b);
  };
  S.world.players.forEach((p, i) => { if (p.dim === S.dim) add(p.name, p.x, p.z, PLAYER_COLORS[i % PLAYER_COLORS.length], `Player ${p.name}`); });
  if (S.world.spawn && S.world.spawn.dim === S.dim) add('World spawn', S.world.spawn.x, S.world.spawn.z, '#ffffff');
  add('Origin', 0, 0);
}

function validate() {
  const btn = $('goBtn'), note = $('goNote');
  let why = '';
  const copyErr = $('copyErr'); copyErr.textContent = '';
  if (!S.world) why = 'Choose a world to begin.';
  else if (S.world.locked) why = 'Close the world in Minecraft first.';
  else if (S.mode === 'copy') {
    const name = $('copyName').value.trim();
    if (!name) { why = 'Enter a folder name for the new world.'; copyErr.textContent = 'A folder name is needed.'; }
    else if (/[<>:"/\\|?*]/.test(name)) { why = 'The folder name has characters Windows does not allow.'; copyErr.textContent = 'Remove < > : " / \\ | ? *'; }
    else if (S.worlds.some((w) => w.dir.toLowerCase() === (S.world.parent + '\\' + name).toLowerCase())) { why = 'That folder name is already used.'; copyErr.textContent = 'A world with this folder name already exists.'; }
  }
  if (!why && !S.eula) why = 'Tick the EULA box to continue.';
  if (!why && S.todo === 0) why = 'Every chunk in this area is already generated.';
  btn.disabled = !!why || !!S.run;
  note.textContent = why || `Ready: ${fmt(S.todo)} chunks, about ${fmtDur(S.todo / S.rate + 25)}.`;
}

// ===================================================================== map drawing
const cv = $('map');
const g = cv.getContext('2d');
let dpr = 1, W = 0, H = 0;
function resize() {
  dpr = window.devicePixelRatio || 1;
  W = cv.clientWidth; H = cv.clientHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  draw();
}
const sx = (wx) => (wx - S.view.x) * S.view.scale + W / 2;
const sz = (wz) => (wz - S.view.z) * S.view.scale + H / 2;
const wx = (px) => (px - W / 2) / S.view.scale + S.view.x;
const wz = (pz) => (pz - H / 2) / S.view.scale + S.view.z;

let raf = 0;
function draw() { if (!raf) raf = requestAnimationFrame(frame); }
function frame(now) {
  raf = 0;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const sc = S.view.scale;

  // background region grid
  g.strokeStyle = 'rgba(255,255,255,0.035)'; g.lineWidth = 1;
  const step = sc < 0.06 ? 2048 : 512;
  g.beginPath();
  for (let x = Math.floor(wx(0) / step) * step; x < wx(W); x += step) { const p = Math.round(sx(x)) + 0.5; g.moveTo(p, 0); g.lineTo(p, H); }
  for (let z = Math.floor(wz(0) / step) * step; z < wz(H); z += step) { const p = Math.round(sz(z)) + 0.5; g.moveTo(0, p); g.lineTo(W, p); }
  g.stroke();

  // terrain
  g.imageSmoothingEnabled = sc < 1;
  g.imageSmoothingQuality = 'high';
  const rs = 512 * sc;
  for (const r of S.regions.values()) {
    const x = sx(r.rx * 512), z = sz(r.rz * 512);
    if (x > W || z > H || x + rs < 0 || z + rs < 0) continue;
    if (r.img) g.drawImage(r.img, x, z, rs + 0.5, rs + 0.5);
    else { g.fillStyle = 'rgba(255,255,255,0.025)'; g.fillRect(x, z, rs, rs); }
  }
  if (!S.world) return;

  // chunk grid
  if (S.grid && sc >= 1) {
    g.strokeStyle = 'rgba(0,0,0,0.22)';
    g.beginPath();
    for (let x = Math.floor(wx(0) / 16) * 16; x < wx(W); x += 16) { const p = Math.round(sx(x)) + 0.5; g.moveTo(p, 0); g.lineTo(p, H); }
    for (let z = Math.floor(wz(0) / 16) * 16; z < wz(H); z += 16) { const p = Math.round(sz(z)) + 0.5; g.moveTo(0, p); g.lineTo(W, p); }
    g.stroke();
  }

  // target area
  const P = S.run ? S.run.params : { x: S.center.x, z: S.center.z, radius: S.radius, shape: S.shape };
  const t = S.run ? S.run.t : target();
  const ax = sx(t.xmin * 16), az = sz(t.zmin * 16), aw = (t.xmax - t.xmin + 1) * 16 * sc, ah = (t.zmax - t.zmin + 1) * 16 * sc;
  const shapePath = () => {
    g.beginPath();
    if (P.shape === 'circle') g.arc(sx(P.x), sz(P.z), P.radius * sc, 0, Math.PI * 2);
    else g.rect(ax, az, aw, ah);
  };
  // dim outside
  g.save();
  g.beginPath(); g.rect(0, 0, W, H);
  if (P.shape === 'circle') { g.moveTo(sx(P.x) + P.radius * sc, sz(P.z)); g.arc(sx(P.x), sz(P.z), P.radius * sc, 0, Math.PI * 2, true); }
  else { g.rect(ax + aw, az, -aw, ah); }
  g.fillStyle = 'rgba(6,8,12,0.42)'; g.fill('evenodd');
  g.restore();

  // chunk overlays
  g.imageSmoothingEnabled = false;
  if (S.run && S.run.canvas) g.drawImage(S.run.canvas, ax, az, aw, ah);
  else if (!S.run && preview.ok && preview.t && preview.t.xmin === t.xmin && preview.t.zmin === t.zmin && preview.t.r === t.r) g.drawImage(preview.canvas, ax, az, aw, ah);

  let animating = false;
  if (S.run) {
    // newly generated chunk flashes
    const fl = S.run.flashes;
    const cs = 16 * sc;
    let keep = 0;
    for (let i = 0; i < fl.length; i += 3) {
      const age = now - fl[i + 2];
      if (age > 900) continue;
      fl[keep++] = fl[i]; fl[keep++] = fl[i + 1]; fl[keep++] = fl[i + 2];
      const a = 1 - age / 900;
      g.fillStyle = `rgba(200,255,214,${(a * 0.85).toFixed(3)})`;
      const pad = cs > 6 ? (1 - a) * cs * 0.3 : 0;
      g.fillRect(sx(fl[i] * 16) + pad, sz(fl[i + 1] * 16) + pad, cs - pad * 2 + 0.5, cs - pad * 2 + 0.5);
    }
    fl.length = keep;
    if (keep) animating = true;
    // active batches
    const pulse = 0.55 + 0.45 * Math.sin(now / 180);
    for (const r of S.run.tiles) {
      const x = sx(r[0] * 16), z = sz(r[1] * 16), w = (r[2] - r[0] + 1) * 16 * sc, h = (r[3] - r[1] + 1) * 16 * sc;
      g.fillStyle = `rgba(246,226,122,${(0.06 + 0.08 * pulse).toFixed(3)})`; g.fillRect(x, z, w, h);
      g.strokeStyle = `rgba(246,226,122,${(0.5 + 0.5 * pulse).toFixed(3)})`; g.lineWidth = 2;
      g.strokeRect(x + 1, z + 1, w - 2, h - 2);
      animating = true;
    }
  }

  // outline
  g.save();
  shapePath();
  g.lineWidth = 2;
  g.strokeStyle = S.run ? 'rgba(91,209,122,0.95)' : 'rgba(91,209,122,0.9)';
  if (!S.run) { g.setLineDash([8, 6]); g.lineDashOffset = -now / 60; animating = true; }
  g.shadowColor = 'rgba(91,209,122,0.6)'; g.shadowBlur = 8;
  g.stroke();
  g.restore();

  // markers
  if (S.world.spawn && S.world.spawn.dim === S.dim) marker(S.world.spawn.x, S.world.spawn.z, 'spawn', 'Spawn', '#ffffff');
  S.world.players.forEach((p, i) => { if (p.dim === S.dim) marker(p.x, p.z, 'player', p.name, PLAYER_COLORS[i % PLAYER_COLORS.length]); });
  // center crosshair
  const cxp = sx(P.x), czp = sz(P.z);
  g.strokeStyle = '#0b0e13'; g.lineWidth = 5;
  crosshair(cxp, czp);
  g.strokeStyle = '#5bd17a'; g.lineWidth = 2;
  crosshair(cxp, czp);
  // size label
  if (!S.run && aw > 80) {
    const label = S.shape === 'circle' ? `radius ${fmt(S.radius)}` : `${fmt(2 * S.radius)} × ${fmt(2 * S.radius)}`;
    g.font = '600 12px "Segoe UI", sans-serif';
    const tw = g.measureText(label).width + 14;
    const lx = cxp - tw / 2, lz = (P.shape === 'circle' ? czp - P.radius * sc : az) - 26;
    g.fillStyle = 'rgba(14,18,26,.85)'; roundRect(lx, lz, tw, 20, 6); g.fill();
    g.fillStyle = '#bff0cc'; g.fillText(label, lx + 7, lz + 14);
  }
  if (animating) draw();
}
function crosshair(x, z) {
  g.beginPath(); g.arc(x, z, 9, 0, Math.PI * 2);
  g.moveTo(x - 15, z); g.lineTo(x - 5, z); g.moveTo(x + 5, z); g.lineTo(x + 15, z);
  g.moveTo(x, z - 15); g.lineTo(x, z - 5); g.moveTo(x, z + 5); g.lineTo(x, z + 15);
  g.stroke();
}
function roundRect(x, y, w, h, r) { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); }
function marker(x, z, kind, label, color) {
  const px = sx(x), pz = sz(z);
  if (px < -50 || pz < -50 || px > W + 50 || pz > H + 50) return;
  g.save();
  if (kind === 'spawn') {
    g.translate(px, pz); g.rotate(Math.PI / 4);
    g.fillStyle = '#0b0e13'; g.fillRect(-7, -7, 14, 14);
    g.fillStyle = color; g.fillRect(-5, -5, 10, 10);
    g.restore(); g.save();
  } else {
    g.beginPath(); g.arc(px, pz, 7, 0, Math.PI * 2); g.fillStyle = '#0b0e13'; g.fill();
    g.beginPath(); g.arc(px, pz, 5, 0, Math.PI * 2); g.fillStyle = color; g.fill();
  }
  g.font = '600 11.5px "Segoe UI", sans-serif';
  g.lineWidth = 3; g.strokeStyle = 'rgba(8,10,14,.85)'; g.strokeText(label, px + 11, pz + 4);
  g.fillStyle = color; g.fillText(label, px + 11, pz + 4);
  g.restore();
}

// ===================================================================== view helpers
function fitTarget() {
  const pad = 1.35;
  const span = Math.max(2 * S.radius * pad, 600);
  S.view.x = S.center.x; S.view.z = S.center.z;
  S.view.scale = Math.min(W / span, H / span) || 0.25;
  draw();
}
function fitAll() {
  if (!S.regions.size) return fitTarget();
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const r of S.regions.values()) { x0 = Math.min(x0, r.rx); x1 = Math.max(x1, r.rx + 1); z0 = Math.min(z0, r.rz); z1 = Math.max(z1, r.rz + 1); }
  const t = target();
  x0 = Math.min(x0 * 512, t.xmin * 16); x1 = Math.max(x1 * 512, (t.xmax + 1) * 16); z0 = Math.min(z0 * 512, t.zmin * 16); z1 = Math.max(z1 * 512, (t.zmax + 1) * 16);
  S.view.x = (x0 + x1) / 2; S.view.z = (z0 + z1) / 2;
  S.view.scale = Math.min(W / ((x1 - x0) * 1.1), H / ((z1 - z0) * 1.1));
  draw();
}
let fly = null;
function flyTo(x, z) {
  const from = { ...S.view }, t0 = performance.now();
  cancelAnimationFrame(fly);
  const step = (now) => {
    const k = Math.min(1, (now - t0) / 380), e = 1 - Math.pow(1 - k, 3);
    S.view.x = from.x + (x - from.x) * e; S.view.z = from.z + (z - from.z) * e;
    draw();
    if (k < 1) fly = requestAnimationFrame(step);
  };
  fly = requestAnimationFrame(step);
}
function zoomAt(px, pz, factor) {
  const bx = wx(px), bz = wz(pz);
  S.view.scale = Math.max(0.01, Math.min(16, S.view.scale * factor));
  S.view.x = bx - (px - W / 2) / S.view.scale;
  S.view.z = bz - (pz - H / 2) / S.view.scale;
  draw();
}

// ===================================================================== map interaction
let drag = null;
cv.addEventListener('pointerdown', (e) => {
  cv.setPointerCapture(e.pointerId);
  drag = { x: e.offsetX, z: e.offsetY, vx: S.view.x, vz: S.view.z, moved: false };
});
cv.addEventListener('pointermove', (e) => {
  const x = e.offsetX, z = e.offsetY;
  if (drag) {
    const dx = x - drag.x, dz = z - drag.z;
    if (Math.abs(dx) + Math.abs(dz) > 4) { drag.moved = true; cv.classList.add('dragging'); }
    if (drag.moved) { S.view.x = drag.vx - dx / S.view.scale; S.view.z = drag.vz - dz / S.view.scale; draw(); }
  }
  updateHover(x, z);
});
cv.addEventListener('pointerup', (e) => {
  if (drag && !drag.moved && S.world && !S.run) setCenter(wx(e.offsetX), wz(e.offsetY));
  drag = null; cv.classList.remove('dragging');
});
cv.addEventListener('pointerleave', () => { $('hover').innerHTML = ''; });
cv.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(e.offsetX, e.offsetY, Math.pow(1.0018, -e.deltaY)); }, { passive: false });
function updateHover(px, pz) {
  if (!S.world) return;
  const x = Math.floor(wx(px)), z = Math.floor(wz(pz));
  const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
  const st = chunkStatus(cx, cz);
  const label = st === 2 ? 'generated' : st === 1 ? 'partial' : st === -1 ? '…' : 'empty';
  $('hover').innerHTML = `<span>X <b>${x}</b></span><span>Z <b>${z}</b></span><span>chunk <b>${cx}, ${cz}</b></span><span>${label}</span>`;
}
$('zoomIn').onclick = () => zoomAt(W / 2, H / 2, 1.5);
$('zoomOut').onclick = () => zoomAt(W / 2, H / 2, 1 / 1.5);
$('zoomFit').onclick = () => (S.run ? fitTarget() : fitAll());
$('toggleGrid').onclick = (e) => { S.grid = !S.grid; e.currentTarget.classList.toggle('on', S.grid); draw(); };

// ===================================================================== sidebar wiring
$('worldBtn').onclick = () => { if (!S.run) openWorldModal(); };
$('emptyPick').onclick = openWorldModal;
$('closeModal').onclick = () => ($('worldModal').hidden = true);
$('worldModal').onclick = (e) => { if (e.target === $('worldModal')) $('worldModal').hidden = true; };
$('browseBtn').onclick = async () => {
  const r = await api(BASE + 'api/pick-folder', {});
  if (r.error) return toast(r.error);
  if (r.dir) { $('worldModal').hidden = true; selectWorld(r.dir); }
};
$('recheckLock').onclick = async () => {
  if (!S.dir) return;
  const info = await api(BASE + 'api/world?' + qs({ dir: S.dir }));
  S.world.locked = info.locked; $('lockWarn').hidden = !info.locked; validate();
  if (!info.locked) toast('The world is closed now. Ready to go.', 'info');
};
$('cx').oninput = () => { S.center.x = Math.round(Number($('cx').value) || 0); scheduleStats(); draw(); };
$('cz').oninput = () => { S.center.z = Math.round(Number($('cz').value) || 0); scheduleStats(); draw(); };
$('cx').onchange = $('cz').onchange = () => flyTo(S.center.x, S.center.z);
$('radiusRange').oninput = (e) => setRadius(sliderToRadius(Number(e.target.value)));
$('radiusRange').onchange = () => fitTarget();
$('radiusInput').onchange = (e) => { setRadius(Number(e.target.value)); fitTarget(); };
for (const b of $('radiusChips').children) b.onclick = () => { setRadius(Number(b.dataset.r)); fitTarget(); };
for (const b of $('shapeSeg').children) b.onclick = () => { S.shape = b.dataset.v; syncInputs(); scheduleStats(); };
for (const r of document.querySelectorAll('input[name=mode]')) r.onchange = () => { S.mode = r.value; validate(); };
$('copyName').oninput = validate;
$('trim').onchange = (e) => (S.trim = e.target.checked);
$('eula').onchange = (e) => { S.eula = e.target.checked; validate(); };
$('mem').oninput = (e) => { S.memory = Number(e.target.value); syncInputs(); };
for (const b of $('parSeg').children) b.onclick = () => { S.parallel = Number(b.dataset.v); for (const x of $('parSeg').children) x.classList.toggle('on', x === b); };
$('consoleHead').onclick = () => $('console').classList.toggle('open');

$('goBtn').onclick = async () => {
  const params = {
    worldDir: S.dir, dim: S.dim, x: S.center.x, z: S.center.z, radius: S.radius, shape: S.shape,
    mode: S.mode, copyName: $('copyName').value.trim(), copyLevelName: S.mode === 'copy' ? `${S.world.name} (pregen)` : null,
    trim: S.trim, eula: S.eula, memoryGB: S.memory, parallel: S.parallel,
  };
  try {
    $('goBtn').disabled = true;
    $('log').innerHTML = '';
    const r = await api(BASE + 'api/job/start', params);
    applyState(r.state);
  } catch (e) { toast(e.message); validate(); }
};
$('cancelBtn').onclick = async () => { $('cancelBtn').disabled = true; $('cancelBtn').textContent = 'Stopping…'; await api(BASE + 'api/job/cancel', {}); };
$('openBtn').onclick = () => S.job && api(BASE + 'api/open-folder', { dir: S.job.outputDir || S.job.sourceDir });
$('againBtn').onclick = async () => {
  const out = S.job && S.job.outputDir;
  await api(BASE + 'api/job/clear', {});
  S.run = null; S.job = null;
  showRun(false);
  setPill('idle', 'Idle');
  // continue from the world that was just written
  if (out) { S.worlds = []; await selectWorld(out); } else if (S.dir) await selectWorld(S.dir, true);
};

// ===================================================================== run view
function showRun(on) { $('setup').hidden = on; $('run').hidden = !on; }
function setPill(cls, text) { const p = $('statusPill'); p.className = 'pill ' + cls; p.querySelector('span').textContent = text; }

async function applyState(st) {
  if (EMBED && st && st.sourceDir !== EMBED_DIR) st = null;
  notifyParent(st ? st.status : 'idle');
  S.job = st;
  if (!st) { if (S.run) { S.run = null; showRun(false); setPill('idle', 'Idle'); validate(); draw(); } return; }
  // attach to a run we did not start in this window (page reload)
  if (!S.run) {
    if (!S.world || S.dir !== st.sourceDir) { await selectWorld(st.sourceDir, true); }
    beginRunView(st);
  }
  if (st.outputDir && S.mapDir !== st.outputDir) { S.mapDir = st.outputDir; }
  showRun(true);
  const live = st.status === 'running';
  setPill(live ? 'running' : st.status, { running: 'Generating', done: 'Done', error: 'Failed', cancelled: 'Stopped' }[st.status] || st.status);
  $('console').classList.toggle('live', live);
  $('cancelBtn').hidden = !live;
  renderPhases(st);
  updateProgress(st);
  if (!live) { showResult(st); finalizeRun(); }
  validate();
}

// After a run: re-fetch every region that changed on disk, then drop the live overlay.
function finalizeRun() {
  const R = S.run;
  if (!R || R.finalized) return;
  R.finalized = true;
  setTimeout(async () => {
    try {
      const list = await api(BASE + 'api/regions?' + qs({ dir: S.mapDir, dim: S.dim }));
      S.totalBytes = list.totalBytes;
      await Promise.all(list.regions.map(async (x) => {
        const key = `${x.rx},${x.rz}`;
        let r = S.regions.get(key);
        if (r && r.v === x.v && r.img) return;
        if (!r) { r = { rx: x.rx, rz: x.rz, v: x.v, img: null, status: null }; S.regions.set(key, r); }
        r.v = x.v;
        await fetchRegion(r, null, 4);
      }));
    } catch {}
    if (S.run === R) { R.canvas = null; R.tiles = []; draw(); }
  }, 2500);
}

function beginRunView(st) {
  const p = st.params;
  S.center = { x: p.x, z: p.z }; S.radius = p.radius; S.shape = p.shape; S.dim = p.dim;
  syncInputs();
  const c0x = Math.floor(p.x / 16), c0z = Math.floor(p.z / 16), r = Math.ceil(p.radius / 16);
  const t = { c0x, c0z, r, xmin: c0x - r, xmax: c0x + r, zmin: c0z - r, zmax: c0z + r };
  const side = 2 * r + 1;
  let canvas = null, ctx = null, img = null;
  if (side <= 4096) {
    canvas = document.createElement('canvas'); canvas.width = side; canvas.height = side;
    ctx = canvas.getContext('2d'); img = ctx.createImageData(side, side);
  }
  S.run = { params: p, t, canvas, ctx, img, side, flashes: [], tiles: [], dirty: false, done: new Set() };
  $('cancelBtn').disabled = false; $('cancelBtn').textContent = 'Stop';
  $('result').hidden = true;
  fitTarget();
  draw();
}

function ovSet(cx, cz, rgba) {
  const R = S.run; if (!R || !R.img) return;
  const x = cx - R.t.xmin, z = cz - R.t.zmin;
  if (x < 0 || z < 0 || x >= R.side || z >= R.side) return;
  const p = (z * R.side + x) * 4, d = R.img.data;
  d[p] = rgba[0]; d[p + 1] = rgba[1]; d[p + 2] = rgba[2]; d[p + 3] = rgba[3];
  R.dirty = true;
}
function flushOverlay() {
  const R = S.run;
  if (R && R.dirty && R.ctx) { R.ctx.putImageData(R.img, 0, 0); R.dirty = false; draw(); }
}
setInterval(flushOverlay, 120);
function clearRegionOverlay(r) {
  const R = S.run; if (!R || !r.status) return;
  for (let i = 0; i < 1024; i++) {
    if (r.status[i] !== 2) continue;
    const cx = r.rx * 32 + (i & 31), cz = r.rz * 32 + (i >> 5);
    if (R.done.has(cx + ',' + cz)) ovSet(cx, cz, [0, 0, 0, 0]);
  }
}

function renderPhases(st) {
  const ol = $('phases'); ol.innerHTML = '';
  for (const ph of st.phases) {
    const li = document.createElement('li');
    li.className = ph.state;
    li.innerHTML = '<span class="ic"></span><span class="lb"></span><span class="dt"></span>';
    li.querySelector('.lb').textContent = ph.label;
    li.querySelector('.dt').textContent = ph.detail || '';
    li.querySelector('.dt').title = ph.detail || '';
    ol.appendChild(li);
  }
  const active = st.phases.find((p) => p.state === 'active');
  $('runSub').textContent = active ? (active.detail || active.label + '…') : '';
}
function updateProgress(st) {
  const pct = st.total ? (st.done / st.total) * 100 : (st.status === 'done' ? 100 : 0);
  $('pct').textContent = pct >= 99.95 || st.status === 'done' ? '100' : pct.toFixed(pct < 10 ? 1 : 0);
  $('bar').style.width = Math.min(100, st.status === 'done' ? 100 : pct) + '%';
  $('rDone').textContent = fmt(st.done);
  $('rLeft').textContent = st.total ? fmt(st.total - st.done) : '-';
  $('rRate').textContent = st.rate ? `${fmt(st.rate)}/s` : '-';
  $('rEta').textContent = st.status === 'running' && st.eta != null ? fmtDur(st.eta) : '-';
  $('rTiles').textContent = S.run ? S.run.tiles.length : 0;
}
setInterval(() => {
  const st = S.job;
  if (st) $('rElapsed').textContent = fmtDur(((st.finishedAt || Date.now()) - st.startedAt) / 1000);
}, 500);

function showResult(st) {
  const box = $('result'); box.hidden = false;
  box.className = 'result' + (st.status === 'error' ? ' err' : st.status === 'cancelled' ? ' warn' : '');
  $('resultIcon').textContent = st.status === 'done' ? '✓' : st.status === 'error' ? '!' : '■';
  const r = st.result || {};
  const where = st.outputDir ? st.outputDir.split(/[\\/]/).pop() : '';
  if (st.status === 'done') {
    $('resultTitle').textContent = 'World ready';
    $('resultText').textContent = `${fmt(r.generated)} chunks generated in ${fmtDur(r.seconds)}` +
      (r.trimmed ? `, ${fmt(r.trimmed)} unfinished edge chunks removed` : '') + `. Saved in "${where}".`;
    if (st.genStartedAt && r.generated > 500) { const rate = r.generated / ((st.finishedAt - st.genStartedAt) / 1000); if (rate > 10) { S.rate = rate; localStorage.setItem('cp.rate', String(Math.round(rate))); } }
  } else if (st.status === 'cancelled') {
    $('resultTitle').textContent = 'Stopped';
    $('resultText').textContent = `${fmt(r.generated)} chunks were generated and saved in "${where}". Run it again on that world to finish the rest.`;
  } else {
    $('resultTitle').textContent = 'Something went wrong';
    $('resultText').textContent = st.error || 'Unknown error. See the console for details.';
  }
  $('openBtn').hidden = !st.outputDir;
}

// ===================================================================== events
function connect() {
  const es = new EventSource(BASE + 'api/events');
  es.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    switch (m.type) {
      case 'hello': if (m.state) applyState(m.state); break;
      case 'state': applyState(m.state); break;
      case 'progress': if (S.job) { Object.assign(S.job, { done: m.done, total: m.total, rate: m.rate, eta: m.eta }); updateProgress(S.job); } break;
      case 'log': addLog(m); break;
      case 'plan': onPlan(m); break;
      case 'chunks': onChunks(m); break;
      case 'tiles': if (S.run) { S.run.tiles = m.tiles; $('rTiles').textContent = m.tiles.length; draw(); } break;
      case 'output': S.mapDir = m.dir; break;
      case 'region': onRegion(m); break;
    }
  };
  es.onerror = () => { /* EventSource reconnects by itself */ };
}
function onPlan(m) {
  const R = S.run; if (!R) return;
  const l = m.pending;
  for (let i = 0; i < l.length; i += 2) ovSet(l[i], l[i + 1], [79, 179, 255, 75]);
  flushOverlay();
}
function onChunks(m) {
  const R = S.run; if (!R) return;
  const now = performance.now();
  const l = m.list;
  for (let i = 0; i < l.length; i += 2) {
    ovSet(l[i], l[i + 1], [91, 209, 122, 165]);
    R.done.add(l[i] + ',' + l[i + 1]);
    if (R.flashes.length < 9000) R.flashes.push(l[i], l[i + 1], now + Math.random() * 250);
  }
  draw();
}
function onRegion(m) {
  if (m.dir !== S.mapDir || m.dim !== S.dim) return;
  const key = `${m.rx},${m.rz}`;
  let r = S.regions.get(key);
  if (!r) { r = { rx: m.rx, rz: m.rz, v: m.v, img: null, status: null }; S.regions.set(key, r); }
  r.v = m.v;
  fetchRegion(r, null, 4);
}
function addLog(m) {
  const box = $('log');
  const d = document.createElement('div');
  d.className = m.level;
  const t = new Date(m.t).toLocaleTimeString(undefined, { hour12: false });
  d.innerHTML = `<span class="t">${t}</span>`;
  d.appendChild(document.createTextNode(m.line));
  const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
  box.appendChild(d);
  while (box.children.length > 600) box.firstChild.remove();
  if (stick) box.scrollTop = box.scrollHeight;
  $('consoleLast').textContent = m.line;
}

// ===================================================================== init
window.addEventListener('resize', resize);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('worldModal').hidden = true; });
resize();
syncInputs();
if (EMBED) {
  document.body.classList.add('embed');
  S.mode = 'inplace';
  $('againBtn').textContent = 'Generate more';
  selectWorld(EMBED_DIR).then(() => connect());
} else connect();
