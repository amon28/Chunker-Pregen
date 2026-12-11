'use strict';
/* Chunk pruning editor: pick the parts of a Java world that Chunker converts, on a map. Embedded in Chunker's
   Dimensions/Pruning tab; the pruning config is kept in sync with Chunker through postMessage. */
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n == null || Number.isNaN(n) ? '-' : Math.round(n).toLocaleString());
const fmtBytes = (b) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} KB` : b < 1e9 ? `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB` : `${(b / 1e9).toFixed(2)} GB`);
const qs = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
const BASE = location.pathname.replace(/[^/]*$/, '');
const URLP = new URLSearchParams(location.search);
const DIR = URLP.get('dir');
const PLAYER_COLORS = ['#ffcf5c', '#ff7eb6', '#7fd6ff', '#b69cff', '#ff9d5c', '#9cffb0'];
// A converted Bedrock world takes about 0.59x the space of the Java region files (measured on a 26.4 world).
const BEDROCK_RATIO = 0.59;

const S = {
  dim: URLP.get('dim') || 'minecraft:overworld',
  world: null, pregen: null,
  mode: 'off', areas: [], sel: -1, tool: 'draw',
  regions: new Map(), sizes: new Map(), loading: 0, loadTotal: 0,
  // Map source: 'java' reads the Java region files; 'preview' uses Chunker's world preview (Bedrock worlds).
  // sizes hold a per-chunk weight: 4 KiB sectors for Java, 1 per chunk for the preview (times unitBytes).
  src: 'java', unitBytes: 4096, ratio: BEDROCK_RATIO,
  view: { x: 0, z: 0, scale: 0.25 }, grid: false,
};

// ===================================================================== Chunker <-> editor
function post(msg) { if (window.parent !== window) window.parent.postMessage({ source: 'chunk-prune', ...msg }, '*'); }
function config() {
  if (S.mode === 'off' || !S.areas.length) return null; // Chunker treats no config as "convert everything"
  return {
    include: S.mode === 'include',
    regions: S.areas.map((a) => {
      const r = { minChunkX: a.minChunkX, minChunkZ: a.minChunkZ, maxChunkX: a.maxChunkX, maxChunkZ: a.maxChunkZ };
      if (a.name) r.name = a.name;
      return r;
    }),
  };
}
let lastSent;
function emit() {
  const c = config(), j = JSON.stringify(c);
  if (j === lastSent) return;
  lastSent = j;
  post({ type: 'change', dim: S.dim, config: c });
}
function applyConfig(c) {
  const j = JSON.stringify(c ?? null);
  if (j === lastSent) return; // our own change coming back
  lastSent = j;
  if (!c || !Array.isArray(c.regions) || !c.regions.length) {
    if (S.areas.length) { S.mode = 'off'; S.areas = []; }
  } else {
    S.mode = c.include === false ? 'exclude' : 'include';
    S.areas = c.regions.map((r) => ({
      minChunkX: Math.min(r.minChunkX, r.maxChunkX), maxChunkX: Math.max(r.minChunkX, r.maxChunkX),
      minChunkZ: Math.min(r.minChunkZ, r.maxChunkZ), maxChunkZ: Math.max(r.minChunkZ, r.maxChunkZ),
      name: r.name || '',
    }));
  }
  if (S.sel >= S.areas.length) S.sel = -1;
  renderSide(); scheduleStats(); draw();
}
window.addEventListener('message', (e) => {
  if (e.source !== window.parent || !e.data || e.data.source !== 'chunker' || e.data.type !== 'pruning') return;
  if (e.data.dim && e.data.dim !== S.dim) {
    S.dim = e.data.dim; S.sel = -1; lastSent = undefined;
    applyConfig(e.data.config);
    renderQuick();
    loadRegions(true);
  } else applyConfig(e.data.config);
});

// ===================================================================== edits
function setMode(m) {
  S.mode = m;
  renderSide(); scheduleStats(); draw(); emit();
}
function ensureOn() { if (S.mode === 'off') S.mode = 'include'; }
function addArea(a, fly) {
  ensureOn();
  S.areas.push(a);
  S.sel = S.areas.length - 1;
  renderSide(); scheduleStats(); draw(); emit();
  if (fly) fitBox(a.minChunkX * 16, a.minChunkZ * 16, (a.maxChunkX + 1) * 16, (a.maxChunkZ + 1) * 16);
}
function removeArea(i) {
  S.areas.splice(i, 1);
  if (S.sel === i) S.sel = -1; else if (S.sel > i) S.sel--;
  renderSide(); scheduleStats(); draw(); emit();
}
function select(i) {
  if (S.sel === i) return;
  S.sel = i; renderSide(); draw();
}
function normalize(a) {
  if (a.minChunkX > a.maxChunkX) [a.minChunkX, a.maxChunkX] = [a.maxChunkX, a.minChunkX];
  if (a.minChunkZ > a.maxChunkZ) [a.minChunkZ, a.maxChunkZ] = [a.maxChunkZ, a.minChunkZ];
  return a;
}
const areaName = (a, i) => a.name || `Area ${i + 1}`;
const areaSize = (a) => `${fmt((a.maxChunkX - a.minChunkX + 1) * 16)} × ${fmt((a.maxChunkZ - a.minChunkZ + 1) * 16)}`;

// ===================================================================== sidebar
const MODE_TEXT = {
  off: 'The <b>whole dimension</b> is converted. Choose <b>Keep areas</b> to convert only the parts you mark, which makes the Bedrock world smaller.',
  include: 'Only chunks <b>inside</b> your areas are converted. Everything shaded red is left out, and Bedrock makes new terrain there when someone explores it.',
  exclude: 'Chunks <b>inside</b> your areas are left out. Everything else is converted.',
};
function renderSide() {
  for (const b of $('modeSeg').children) b.classList.toggle('on', b.dataset.v === S.mode);
  $('modeText').innerHTML = MODE_TEXT[S.mode];
  $('areaHint').textContent = S.areas.length ? 'click one to edit · Delete removes it' : 'drag on the map to draw';
  $('noAreas').hidden = S.areas.length > 0;
  const list = $('areaList');
  list.innerHTML = '';
  S.areas.forEach((a, i) => {
    const el = document.createElement('div');
    el.className = 'area' + (S.mode === 'exclude' ? ' ex' : '') + (i === S.sel ? ' sel' : '');
    el.innerHTML = `<div class="area-top"><span class="sw"></span><input class="name" spellcheck="false"><small></small>
        <button class="icon-btn fly" title="Show on map"><svg viewBox="0 0 16 16" width="13" height="13"><circle cx="8" cy="8" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 1v3M8 12v3M1 8h3M12 8h3" stroke="currentColor" stroke-width="1.6"/></svg></button>
        <button class="icon-btn del" title="Remove area"><svg viewBox="0 0 16 16" width="12" height="12"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>
      <div class="area-coords"><span></span><span>X</span><span>Z</span>
        <span>From</span><input data-k="x0" type="number"><input data-k="z0" type="number">
        <span>To</span><input data-k="x1" type="number"><input data-k="z1" type="number">
        <div class="note">Block coordinates. Edges snap to whole chunks (16 blocks).</div></div>`;
    const name = el.querySelector('.name');
    name.value = a.name; name.placeholder = `Area ${i + 1}`;
    name.oninput = () => { a.name = name.value.trim(); draw(); emit(); };
    el.querySelector('small').textContent = areaSize(a);
    const vals = { x0: a.minChunkX * 16, z0: a.minChunkZ * 16, x1: a.maxChunkX * 16 + 15, z1: a.maxChunkZ * 16 + 15 };
    for (const inp of el.querySelectorAll('.area-coords input')) {
      inp.value = vals[inp.dataset.k];
      inp.onchange = () => {
        const c = Math.floor((Math.round(Number(inp.value)) || 0) / 16);
        const k = inp.dataset.k;
        if (k === 'x0') a.minChunkX = c; else if (k === 'z0') a.minChunkZ = c; else if (k === 'x1') a.maxChunkX = c; else a.maxChunkZ = c;
        normalize(a); renderSide(); scheduleStats(); draw(); emit();
      };
    }
    el.querySelector('.fly').onclick = (e) => { e.stopPropagation(); select(i); fitBox(a.minChunkX * 16, a.minChunkZ * 16, (a.maxChunkX + 1) * 16, (a.maxChunkZ + 1) * 16); };
    el.querySelector('.del').onclick = (e) => { e.stopPropagation(); removeArea(i); };
    el.onclick = (e) => { if (e.target.tagName !== 'INPUT') select(i); };
    list.appendChild(el);
  });
  renderLegend();
}
function renderLegend() {
  const L = $('legend');
  if (S.mode === 'off' || !S.areas.length) L.innerHTML = '<span><i class="lg-none"></i>Everything is converted</span>';
  else if (S.mode === 'include') L.innerHTML = '<span><i class="lg-keep"></i>Converted</span><span><i class="lg-gone"></i>Left out</span>';
  else L.innerHTML = '<span><i class="lg-gone"></i>Left out</span><span>Rest is converted</span>';
}
function renderQuick() {
  const box = $('quickChips'); box.innerHTML = '';
  if (!S.world) return;
  const radius = () => Math.max(16, Math.min(30000, Math.round(Number($('quickRadius').value) || 500)));
  const add = (label, x, z, color, fixedR) => {
    const b = document.createElement('button');
    b.className = 'add';
    b.innerHTML = `${color ? `<span class="dot" style="background:${color}"></span>` : ''}<span></span><small>${fmt(x)}, ${fmt(z)}</small>`;
    b.querySelector('span:not(.dot)').textContent = label;
    b.onclick = () => {
      const r = fixedR || radius();
      addArea({ minChunkX: Math.floor((x - r) / 16), maxChunkX: Math.floor((x + r) / 16), minChunkZ: Math.floor((z - r) / 16), maxChunkZ: Math.floor((z + r) / 16), name: label }, true);
    };
    box.appendChild(b);
  };
  const pg = S.pregen;
  if (pg && pg.dim === S.dim) add('Pre-generated area', pg.x, pg.z, '#4fb3ff', pg.radius);
  S.world.players.forEach((p, i) => { if (p.dim === S.dim) add(p.name, p.x, p.z, PLAYER_COLORS[i % PLAYER_COLORS.length]); });
  if (S.world.spawn && S.world.spawn.dim === S.dim) add('World spawn', S.world.spawn.x, S.world.spawn.z, '#ffffff');
  if (!box.children.length) add('Origin', 0, 0);
}
for (const b of $('modeSeg').children) b.onclick = () => setMode(b.dataset.v);
for (const b of $('toolSeg').children) b.onclick = () => setTool(b.dataset.v);
function setTool(t) {
  S.tool = t;
  for (const b of $('toolSeg').children) b.classList.toggle('on', b.dataset.v === t);
  cv.className = 'tool-' + t;
}

// ===================================================================== world data
async function api(path) {
  const r = await fetch(path);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.className = 'toast'; t.hidden = false;
  clearTimeout(toast.tm); toast.tm = setTimeout(() => (t.hidden = true), 5200);
}
const b64 = (s) => { const bin = atob(s); const a = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) a[k] = bin.charCodeAt(k); return a; };

let loadGen = 0;
async function loadRegions(fit) {
  const gen = ++loadGen;
  S.regions = new Map(); S.sizes = new Map();
  scheduleStats(); draw();
  let list;
  try {
    if (S.src === 'preview') {
      let pm;
      for (;;) {
        pm = await api(BASE + 'api/pmap?' + qs({ dir: DIR }));
        if (gen !== loadGen) return;
        if (pm.ready) break;
        $('mapLoading').hidden = false;
        $('mapLoadingText').textContent = 'Making world preview…';
        await new Promise((r) => setTimeout(r, 2500));
      }
      const regs = (pm.dims[S.dim] || { regions: [] }).regions;
      S.unitBytes = pm.totalChunks ? pm.inputBytes / pm.totalChunks : 0; S.ratio = 1;
      list = { regions: regs.map((r) => ({ rx: r.rx, rz: r.rz, v: 'p' })) };
      for (const r of regs) S.sizes.set(`${r.rx},${r.rz}`, b64(r.sectors));
    } else {
      const [l, sz] = await Promise.all([api(BASE + 'api/regions?' + qs({ dir: DIR, dim: S.dim })), api(BASE + 'api/sizes?' + qs({ dir: DIR, dim: S.dim }))]);
      list = l;
      if (gen !== loadGen) return;
      S.unitBytes = 4096; S.ratio = BEDROCK_RATIO;
      for (const r of sz.regions) S.sizes.set(`${r.rx},${r.rz}`, b64(r.sectors));
    }
  } catch (e) { return toast(e.message); }
  for (const r of list.regions) S.regions.set(`${r.rx},${r.rz}`, { rx: r.rx, rz: r.rz, v: r.v, img: null, status: null });
  S.loadTotal = list.regions.length; S.loading = 0;
  updateLoading();
  if (fit) { if (S.areas.length) fitAreas(); else fitAll(); }
  scheduleStats();
  const order = [...S.regions.values()].sort((a, b) => dist2(a) - dist2(b));
  let i = 0;
  const worker = async () => {
    while (i < order.length && gen === loadGen) {
      await fetchRegion(order[i++], gen);
      S.loading++; updateLoading();
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}
const dist2 = (r) => ((r.rx + 0.5) * 512 - S.view.x) ** 2 + ((r.rz + 0.5) * 512 - S.view.z) ** 2;
async function fetchRegion(r, gen) {
  try {
    const res = await fetch(BASE + (S.src === 'preview' ? 'api/ptile?' : 'api/region?') + qs({ dir: DIR, dim: S.dim, rx: r.rx, rz: r.rz, v: r.v }));
    if (!res.ok) return;
    const st = res.headers.get('X-Status');
    const img = await createImageBitmap(await res.blob());
    if (gen !== loadGen) return;
    r.img = img;
    if (st) r.status = b64(st);
    draw();
  } catch {}
}
function updateLoading() {
  $('mapLoading').hidden = S.loading >= S.loadTotal;
  $('mapLoadingText').textContent = `Mapping world… ${S.loading}/${S.loadTotal} regions`;
}

// ===================================================================== stats
const inArea = (a, cx, cz) => cx >= a.minChunkX && cx <= a.maxChunkX && cz >= a.minChunkZ && cz <= a.maxChunkZ;
const inAny = (cx, cz) => S.areas.some((a) => inArea(a, cx, cz));
function regionRelation(rx, rz) {
  const x0 = rx * 32, z0 = rz * 32, x1 = x0 + 31, z1 = z0 + 31;
  let touches = false;
  for (const a of S.areas) {
    if (a.minChunkX <= x0 && a.maxChunkX >= x1 && a.minChunkZ <= z0 && a.maxChunkZ >= z1) return 'in';
    if (a.maxChunkX >= x0 && a.minChunkX <= x1 && a.maxChunkZ >= z0 && a.minChunkZ <= z1) touches = true;
  }
  return touches ? 'partial' : 'out';
}
function kept(cx, cz) {
  if (S.mode === 'off' || !S.areas.length) return true;
  const inside = inAny(cx, cz);
  return S.mode === 'include' ? inside : !inside;
}
let statsTimer = null;
function scheduleStats() { clearTimeout(statsTimer); statsTimer = setTimeout(recomputeStats, 60); }
function recomputeStats() {
  if (!S.sizes.size) { for (const id of ['stAll', 'stKept', 'stGone', 'stSize']) $(id).textContent = '…'; return; }
  const active = S.mode !== 'off' && S.areas.length > 0;
  let all = 0, keep = 0, allB = 0, keepB = 0;
  for (const [key, sec] of S.sizes) {
    const [rx, rz] = key.split(',').map(Number);
    const rel = active ? regionRelation(rx, rz) : 'in';
    for (let i = 0; i < 1024; i++) {
      const s = sec[i];
      if (!s) continue;
      const b = s * S.unitBytes;
      all++; allB += b;
      let k = true;
      if (active) {
        const inside = rel === 'in' ? true : rel === 'out' ? false : inAny(rx * 32 + (i & 31), rz * 32 + (i >> 5));
        k = S.mode === 'include' ? inside : !inside;
      }
      if (k) { keep++; keepB += b; }
    }
  }
  const pct = all ? Math.round((keep / all) * 100) : 0;
  $('stAll').textContent = fmt(all);
  $('stKept').textContent = active ? `${fmt(keep)} (${pct}%)` : fmt(keep);
  $('stGone').textContent = fmt(all - keep);
  $('stSize').textContent = keepB ? '~' + fmtBytes(keepB * S.ratio) : '-';
  $('stSize').title = S.src === 'preview'
    ? `Estimated from the input world's size (${fmtBytes(allB)} for this dimension's chunks).`
    : `About ${fmtBytes(keepB)} of Java chunk data is converted (of ${fmtBytes(allB)}).`;
}

// ===================================================================== map drawing
const cv = $('map');
const g = cv.getContext('2d');
const shade = document.createElement('canvas');
const sg = shade.getContext('2d');
let hatch = null;
let dpr = 1, W = 0, H = 0;
function resize() {
  dpr = window.devicePixelRatio || 1;
  W = cv.clientWidth; H = cv.clientHeight;
  cv.width = shade.width = Math.round(W * dpr); cv.height = shade.height = Math.round(H * dpr);
  draw();
}
const sx = (x) => (x - S.view.x) * S.view.scale + W / 2;
const sz = (z) => (z - S.view.z) * S.view.scale + H / 2;
const wx = (px) => (px - W / 2) / S.view.scale + S.view.x;
const wz = (pz) => (pz - H / 2) / S.view.scale + S.view.z;
const chunkAt = (px, pz) => ({ cx: Math.floor(wx(px) / 16), cz: Math.floor(wz(pz) / 16) });
function areaRect(a) {
  const x = sx(a.minChunkX * 16), z = sz(a.minChunkZ * 16);
  return { x, z, w: sx((a.maxChunkX + 1) * 16) - x, h: sz((a.maxChunkZ + 1) * 16) - z };
}
function hatchPattern(ctx) {
  if (!hatch) {
    const p = document.createElement('canvas'); p.width = p.height = 10;
    const pc = p.getContext('2d');
    pc.strokeStyle = 'rgba(239,93,93,0.38)'; pc.lineWidth = 2;
    pc.beginPath(); pc.moveTo(-2, 12); pc.lineTo(12, -2); pc.moveTo(-2, 2); pc.lineTo(2, -2); pc.moveTo(8, 12); pc.lineTo(12, 8); pc.stroke();
    hatch = p;
  }
  return ctx.createPattern(hatch, 'repeat');
}

let raf = 0;
function draw() { if (!raf) raf = requestAnimationFrame(frame); }
function frame(now) {
  raf = 0;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const sc = S.view.scale;

  g.strokeStyle = 'rgba(255,255,255,0.035)'; g.lineWidth = 1;
  const step = sc < 0.06 ? 2048 : 512;
  g.beginPath();
  for (let x = Math.floor(wx(0) / step) * step; x < wx(W); x += step) { const p = Math.round(sx(x)) + 0.5; g.moveTo(p, 0); g.lineTo(p, H); }
  for (let z = Math.floor(wz(0) / step) * step; z < wz(H); z += step) { const p = Math.round(sz(z)) + 0.5; g.moveTo(0, p); g.lineTo(W, p); }
  g.stroke();

  g.imageSmoothingEnabled = sc < 1; g.imageSmoothingQuality = 'high';
  const rs = 512 * sc;
  for (const r of S.regions.values()) {
    const x = sx(r.rx * 512), z = sz(r.rz * 512);
    if (x > W || z > H || x + rs < 0 || z + rs < 0) continue;
    if (r.img) g.drawImage(r.img, x, z, rs + 0.5, rs + 0.5);
    else { g.fillStyle = 'rgba(255,255,255,0.025)'; g.fillRect(x, z, rs, rs); }
  }
  if (S.grid && sc >= 1) {
    g.strokeStyle = 'rgba(0,0,0,0.22)';
    g.beginPath();
    for (let x = Math.floor(wx(0) / 16) * 16; x < wx(W); x += 16) { const p = Math.round(sx(x)) + 0.5; g.moveTo(p, 0); g.lineTo(p, H); }
    for (let z = Math.floor(wz(0) / 16) * 16; z < wz(H); z += 16) { const p = Math.round(sz(z)) + 0.5; g.moveTo(0, p); g.lineTo(W, p); }
    g.stroke();
  }

  // what gets left out
  const areas = S.areas.slice();
  const draft = act && act.kind === 'draw' && act.moved ? normalize({ minChunkX: act.c0.cx, minChunkZ: act.c0.cz, maxChunkX: act.c1.cx, maxChunkZ: act.c1.cz }) : null;
  const on = S.mode !== 'off' || draft;
  const mode = S.mode === 'off' ? 'include' : S.mode;
  if (on && (areas.length || draft)) {
    const all = draft ? areas.concat([draft]) : areas;
    if (mode === 'include') {
      sg.setTransform(dpr, 0, 0, dpr, 0, 0);
      sg.globalCompositeOperation = 'source-over';
      sg.clearRect(0, 0, W, H);
      sg.fillStyle = 'rgba(40,8,12,0.58)'; sg.fillRect(0, 0, W, H);
      sg.fillStyle = hatchPattern(sg); sg.fillRect(0, 0, W, H);
      sg.globalCompositeOperation = 'destination-out';
      sg.fillStyle = '#000';
      for (const a of all) { const r = areaRect(a); sg.fillRect(r.x, r.z, r.w, r.h); }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.drawImage(shade, 0, 0);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    } else {
      const pat = hatchPattern(g);
      for (const a of all) {
        const r = areaRect(a);
        g.fillStyle = 'rgba(40,8,12,0.55)'; g.fillRect(r.x, r.z, r.w, r.h);
        g.fillStyle = pat; g.fillRect(r.x, r.z, r.w, r.h);
      }
    }
  }

  // outlines, labels and handles
  const col = S.mode === 'exclude' ? '#ef5d5d' : S.mode === 'include' ? '#5bd17a' : 'rgba(220,226,236,.55)';
  S.areas.forEach((a, i) => {
    const r = areaRect(a), selected = i === S.sel;
    g.save();
    g.strokeStyle = col; g.lineWidth = selected ? 2.5 : 1.5;
    if (S.mode === 'off') g.setLineDash([6, 5]);
    if (selected) { g.shadowColor = col; g.shadowBlur = 10; }
    g.strokeRect(r.x, r.z, r.w, r.h);
    g.restore();
    if (r.w > 60) label(`${areaName(a, i)} · ${areaSize(a)}`, r.x + r.w / 2, r.z - 8, selected ? col : 'rgba(231,234,240,.85)');
    if (selected) for (const h of handles(r)) { g.fillStyle = '#0b0e13'; g.fillRect(h.x - 5, h.z - 5, 10, 10); g.fillStyle = col; g.fillRect(h.x - 3.5, h.z - 3.5, 7, 7); }
  });
  if (draft) {
    const r = areaRect(draft);
    g.save(); g.strokeStyle = S.mode === 'exclude' ? '#ef5d5d' : '#5bd17a'; g.lineWidth = 2; g.setLineDash([7, 5]); g.lineDashOffset = -now / 50;
    g.strokeRect(r.x, r.z, r.w, r.h); g.restore();
    label(areaSize(draft), r.x + r.w / 2, r.z - 8, '#bff0cc');
    draw();
  }

  if (S.world) {
    if (S.world.spawn && S.world.spawn.dim === S.dim) marker(S.world.spawn.x, S.world.spawn.z, 'spawn', 'Spawn', '#ffffff');
    S.world.players.forEach((p, i) => { if (p.dim === S.dim) marker(p.x, p.z, 'player', p.name, PLAYER_COLORS[i % PLAYER_COLORS.length]); });
  }
}
function handles(r) {
  const mx = r.x + r.w / 2, mz = r.z + r.h / 2, x1 = r.x + r.w, z1 = r.z + r.h;
  return [
    { x: r.x, z: r.z, k: 'nw' }, { x: mx, z: r.z, k: 'n' }, { x: x1, z: r.z, k: 'ne' }, { x: x1, z: mz, k: 'e' },
    { x: x1, z: z1, k: 'se' }, { x: mx, z: z1, k: 's' }, { x: r.x, z: z1, k: 'sw' }, { x: r.x, z: mz, k: 'w' },
  ];
}
function label(text, x, z, color) {
  g.font = '600 12px "Segoe UI", sans-serif';
  const tw = g.measureText(text).width + 14;
  g.fillStyle = 'rgba(14,18,26,.86)';
  g.beginPath(); g.roundRect ? g.roundRect(x - tw / 2, z - 20, tw, 20, 6) : g.rect(x - tw / 2, z - 20, tw, 20); g.fill();
  g.fillStyle = color; g.fillText(text, x - tw / 2 + 7, z - 6);
}
function marker(x, z, kind, text, color) {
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
  g.lineWidth = 3; g.strokeStyle = 'rgba(8,10,14,.85)'; g.strokeText(text, px + 11, pz + 4);
  g.fillStyle = color; g.fillText(text, px + 11, pz + 4);
  g.restore();
}

// ===================================================================== view helpers
function fitBox(x0, z0, x1, z1, pad = 1.3) {
  S.view.x = (x0 + x1) / 2; S.view.z = (z0 + z1) / 2;
  S.view.scale = Math.max(0.01, Math.min(16, Math.min(W / Math.max(64, (x1 - x0) * pad), H / Math.max(64, (z1 - z0) * pad)))) || 0.25;
  draw();
}
function fitAll() {
  if (!S.regions.size) {
    const p = S.world && (S.world.players.find((x) => x.dim === S.dim) || (S.world.spawn && S.world.spawn.dim === S.dim ? S.world.spawn : null));
    return p ? fitBox(p.x - 300, p.z - 300, p.x + 300, p.z + 300) : fitBox(-300, -300, 300, 300);
  }
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const r of S.regions.values()) { x0 = Math.min(x0, r.rx); x1 = Math.max(x1, r.rx + 1); z0 = Math.min(z0, r.rz); z1 = Math.max(z1, r.rz + 1); }
  fitBox(x0 * 512, z0 * 512, x1 * 512, z1 * 512, 1.08);
}
function fitAreas() {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const a of S.areas) { x0 = Math.min(x0, a.minChunkX); x1 = Math.max(x1, a.maxChunkX + 1); z0 = Math.min(z0, a.minChunkZ); z1 = Math.max(z1, a.maxChunkZ + 1); }
  fitBox(x0 * 16, z0 * 16, x1 * 16, z1 * 16, 1.6);
}
function zoomAt(px, pz, f) {
  const bx = wx(px), bz = wz(pz);
  S.view.scale = Math.max(0.01, Math.min(16, S.view.scale * f));
  S.view.x = bx - (px - W / 2) / S.view.scale; S.view.z = bz - (pz - H / 2) / S.view.scale;
  draw();
}

// ===================================================================== map interaction
let act = null, space = false;
const CURSOR = { nw: 'c-nwse', se: 'c-nwse', ne: 'c-nesw', sw: 'c-nesw', n: 'c-ns', s: 'c-ns', e: 'c-ew', w: 'c-ew', move: 'c-move' };
function hitTest(px, pz) {
  const order = S.sel >= 0 ? [S.sel, ...S.areas.keys()].filter((v, i, arr) => arr.indexOf(v) === i) : [...S.areas.keys()].reverse();
  for (const i of order) {
    const r = areaRect(S.areas[i]);
    if (i === S.sel) for (const h of handles(r)) if (Math.abs(px - h.x) <= 7 && Math.abs(pz - h.z) <= 7) return { i, handle: h.k };
    const inX = px >= r.x - 5 && px <= r.x + r.w + 5, inZ = pz >= r.z - 5 && pz <= r.z + r.h + 5;
    if (!inX || !inZ) continue;
    const e = 5;
    const n = Math.abs(pz - r.z) <= e, s = Math.abs(pz - (r.z + r.h)) <= e, w = Math.abs(px - r.x) <= e, east = Math.abs(px - (r.x + r.w)) <= e;
    const edge = (n ? 'n' : s ? 's' : '') + (w ? 'w' : east ? 'e' : '');
    if (edge && (r.w > 16 || r.h > 16)) return { i, handle: edge };
    if (px >= r.x && px <= r.x + r.w && pz >= r.z && pz <= r.z + r.h) return { i, handle: null };
  }
  return null;
}
function updateCursor(px, pz) {
  if (act) return;
  let c = 'tool-' + S.tool;
  if (S.tool === 'draw' && !space) { const h = hitTest(px, pz); if (h) c = CURSOR[h.handle || 'move']; }
  if (space) c = 'tool-pan';
  cv.className = c;
}
cv.addEventListener('contextmenu', (e) => e.preventDefault());
cv.addEventListener('pointerdown', (e) => {
  cv.setPointerCapture(e.pointerId);
  const px = e.offsetX, pz = e.offsetY;
  if (e.button !== 0 || S.tool === 'pan' || space) {
    act = { kind: 'pan', x: px, z: pz, vx: S.view.x, vz: S.view.z, moved: false };
    return;
  }
  const hit = hitTest(px, pz);
  if (hit) {
    select(hit.i);
    act = { kind: hit.handle ? 'resize' : 'move', i: hit.i, handle: hit.handle, start: chunkAt(px, pz), orig: { ...S.areas[hit.i] }, moved: false };
  } else {
    const c = chunkAt(px, pz);
    act = { kind: 'draw', c0: c, c1: c, x: px, z: pz, moved: false };
  }
});
cv.addEventListener('pointermove', (e) => {
  const px = e.offsetX, pz = e.offsetY;
  hover(px, pz);
  if (!act) return updateCursor(px, pz);
  if (act.kind === 'pan') {
    const dx = px - act.x, dz = pz - act.z;
    if (Math.abs(dx) + Math.abs(dz) > 3) { act.moved = true; cv.className = 'dragging'; }
    if (act.moved) { S.view.x = act.vx - dx / S.view.scale; S.view.z = act.vz - dz / S.view.scale; draw(); }
    return;
  }
  const c = chunkAt(px, pz);
  if (act.kind === 'draw') {
    if (!act.moved && Math.abs(px - act.x) + Math.abs(pz - act.z) > 4) act.moved = true;
    act.c1 = c; draw();
    return;
  }
  const a = S.areas[act.i], o = act.orig, dx = c.cx - act.start.cx, dz = c.cz - act.start.cz;
  if (dx || dz) act.moved = true;
  if (act.kind === 'move') {
    a.minChunkX = o.minChunkX + dx; a.maxChunkX = o.maxChunkX + dx; a.minChunkZ = o.minChunkZ + dz; a.maxChunkZ = o.maxChunkZ + dz;
  } else {
    const h = act.handle;
    a.minChunkX = h.includes('w') ? Math.min(c.cx, o.maxChunkX) : o.minChunkX;
    a.maxChunkX = h.includes('e') ? Math.max(c.cx, o.minChunkX) : o.maxChunkX;
    a.minChunkZ = h.includes('n') ? Math.min(c.cz, o.maxChunkZ) : o.minChunkZ;
    a.maxChunkZ = h.includes('s') ? Math.max(c.cz, o.minChunkZ) : o.maxChunkZ;
  }
  scheduleStats(); draw();
});
cv.addEventListener('pointerup', (e) => {
  const a = act; act = null;
  if (!a) return;
  if (a.kind === 'draw') {
    if (a.moved) addArea(normalize({ minChunkX: a.c0.cx, minChunkZ: a.c0.cz, maxChunkX: a.c1.cx, maxChunkZ: a.c1.cz, name: '' }));
    else select(-1);
  } else if (a.kind === 'move' || a.kind === 'resize') {
    if (a.moved) { renderSide(); emit(); }
  }
  updateCursor(e.offsetX, e.offsetY);
  draw();
});
cv.addEventListener('pointerleave', () => { $('hover').innerHTML = ''; });
cv.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(e.offsetX, e.offsetY, Math.pow(1.0018, -e.deltaY)); }, { passive: false });
function hover(px, pz) {
  const x = Math.floor(wx(px)), z = Math.floor(wz(pz));
  const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
  const sec = S.sizes.get(`${Math.floor(cx / 32)},${Math.floor(cz / 32)}`);
  const exists = sec && sec[(cx & 31) + (cz & 31) * 32] > 0;
  const what = !exists ? 'not generated' : kept(cx, cz) ? '<b class="k">converted</b>' : '<b class="r">left out</b>';
  $('hover').innerHTML = `<span>X <b>${x}</b></span><span>Z <b>${z}</b></span><span>chunk <b>${cx}, ${cz}</b></span><span>${what}</span>`;
}
window.addEventListener('keydown', (e) => {
  const typing = e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');
  if (typing) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel >= 0) { e.preventDefault(); removeArea(S.sel); }
  else if (e.key === 'Escape') { act = null; select(-1); draw(); }
  else if (e.key === ' ' && !space) { space = true; cv.className = 'tool-pan'; e.preventDefault(); }
  else if (e.key === 'd' || e.key === 'D') setTool('draw');
  else if (e.key === 'm' || e.key === 'M') setTool('pan');
});
window.addEventListener('keyup', (e) => { if (e.key === ' ') { space = false; cv.className = 'tool-' + S.tool; } });
$('zoomIn').onclick = () => zoomAt(W / 2, H / 2, 1.5);
$('zoomOut').onclick = () => zoomAt(W / 2, H / 2, 1 / 1.5);
$('zoomFit').onclick = () => fitAll();
$('toggleGrid').onclick = (e) => { S.grid = !S.grid; e.currentTarget.classList.toggle('on', S.grid); draw(); };

// ===================================================================== init
window.addEventListener('resize', resize);
resize();
setTool('draw');
renderSide();
(async () => {
  try { S.world = await api(BASE + 'api/world?' + qs({ dir: DIR })); } catch (e) { toast(e.message); }
  if (S.world && S.world.format === 'bedrock') S.src = 'preview';
  try {
    const st = (await api(BASE + 'api/job')).state;
    if (st && st.params && String(st.sourceDir).toLowerCase() === String(DIR).toLowerCase()) S.pregen = st.params;
  } catch {}
  renderQuick();
  await loadRegions(true);
})();
$('quickRadius').onchange = () => renderQuick();
post({ type: 'ready' });
