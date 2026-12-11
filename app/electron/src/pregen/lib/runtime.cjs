'use strict';
// Finding a Java runtime and fetching the official server jar for a Minecraft version.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { MC_DIR } = require('./world.cjs');

const LOCALAPPDATA = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');

function javaMajor(home) {
  try {
    const rel = fs.readFileSync(path.join(home, 'release'), 'utf8');
    const m = /JAVA_VERSION="([^"]+)"/.exec(rel);
    if (!m) return null;
    const parts = m[1].split(/[._-]/).map(Number);
    return parts[0] === 1 ? parts[1] : parts[0];
  } catch { return null; }
}

function findJavas() {
  const homes = new Set();
  const addHome = (h) => { if (h && fs.existsSync(path.join(h, 'bin', 'java.exe'))) homes.add(path.resolve(h)); };
  const scanParent = (dir, depth = 1) => {
    let names = []; try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const d of names) {
      if (!d.isDirectory()) continue;
      const p = path.join(dir, d.name);
      if (fs.existsSync(path.join(p, 'bin', 'java.exe'))) addHome(p);
      else if (depth > 0) scanParent(p, depth - 1);
    }
  };
  if (process.env.JAVA_HOME) addHome(process.env.JAVA_HOME);
  for (const pf of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
    for (const vendor of ['Eclipse Adoptium', 'Java', 'Microsoft', 'Zulu', 'BellSoft', 'Amazon Corretto', 'Semeru', 'GraalVM']) scanParent(path.join(pf, vendor), 1);
  }
  // Minecraft launcher runtimes: runtime/<component>/windows-x64/<component>/
  scanParent(path.join(MC_DIR, 'runtime'), 3);
  let pkgs = []; try { pkgs = fs.readdirSync(path.join(LOCALAPPDATA, 'Packages')).filter((n) => n.startsWith('Microsoft.4297127D64EC6')); } catch {}
  for (const p of pkgs) scanParent(path.join(LOCALAPPDATA, 'Packages', p, 'LocalCache', 'Local', 'runtime'), 3);
  return [...homes].map((h) => ({ home: h, exe: path.join(h, 'bin', 'java.exe'), major: javaMajor(h) })).filter((j) => j.major);
}

function pickJava(required) {
  const all = findJavas();
  const ok = all.filter((j) => j.major >= (required || 8)).sort((a, b) => a.major - b.major);
  return { java: ok.find((j) => j.major === required) || ok[0] || null, all };
}

async function fetchJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return r.json();
}

async function versionJson(version) {
  const local = path.join(MC_DIR, 'versions', version, `${version}.json`);
  try { const j = JSON.parse(fs.readFileSync(local, 'utf8')); if (j.downloads && j.downloads.server) return j; } catch {}
  const manifest = await fetchJson('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
  const v = manifest.versions.find((x) => x.id === version);
  if (!v) throw new Error(`Minecraft version "${version}" is not in Mojang's version list`);
  return fetchJson(v.url);
}

function sha1File(f) {
  return crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
}

// Returns {jar, javaMajor}. Downloads into dataDir/servers/<version>/server.jar when needed.
async function ensureServerJar(version, dataDir, onProgress) {
  const vj = await versionJson(version);
  const dl = vj.downloads && vj.downloads.server;
  if (!dl) throw new Error(`Mojang has no dedicated server download for ${version}`);
  const javaMajorReq = vj.javaVersion ? vj.javaVersion.majorVersion : 8;
  const dir = path.join(dataDir, 'servers', version);
  const jar = path.join(dir, 'server.jar');
  if (fs.existsSync(jar) && sha1File(jar) === dl.sha1) return { jar, javaMajor: javaMajorReq, cached: true };
  fs.mkdirSync(dir, { recursive: true });
  const r = await fetch(dl.url);
  if (!r.ok || !r.body) throw new Error(`Download failed: HTTP ${r.status}`);
  const total = dl.size || Number(r.headers.get('content-length')) || 0;
  const tmp = jar + '.part';
  const out = fs.createWriteStream(tmp);
  let got = 0;
  for await (const chunk of r.body) {
    got += chunk.length;
    if (!out.write(chunk)) await new Promise((res) => out.once('drain', res));
    if (onProgress) onProgress(got, total);
  }
  await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
  if (sha1File(tmp) !== dl.sha1) { fs.rmSync(tmp, { force: true }); throw new Error('Server jar checksum mismatch'); }
  fs.renameSync(tmp, jar);
  return { jar, javaMajor: javaMajorReq, cached: false };
}

module.exports = { findJavas, pickJava, ensureServerJar };
