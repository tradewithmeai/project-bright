#!/usr/bin/env node
/**
 * render-clip.mjs — repeatable Unity -> Remotion bridge render tool.
 *
 * Turns a bridge JOB (which model, which clip, camera, frames, output) into the exact,
 * ready-to-run C# render payload for the Unity MCP `execute_code` tool — so we never
 * hand-write the render loop again. It renders an imported model's AnimationClip to a
 * PNG frame sequence under apps/claude-remotion/public/bridge/<name>/, which the
 * Remotion `BridgeSpinCube` composite (engine="unity") loops.
 *
 * WHY it stops at "emit the payload": the render runs INSIDE the live Unity Editor via
 * MCP (needs the Editor + the MCP-for-Unity bridge running). This tool is the
 * deterministic, versioned front-end; the operator/agent feeds the emitted C# to
 * `execute_code`. When the standalone C# Unity bridge lands, swap the delivery to
 * `Unity.exe -batchmode -executeMethod` and keep this exact job/template contract.
 *
 * Usage:
 *   node motion/tools/unity-bridge/render-clip.mjs \
 *     --name spincube-unity \
 *     --model Assets/Models/SpinCube_Test/SpinCube_Test.fbx \
 *     [--clip Scene] [--frames 48] [--size 512x512] [--fov 32] \
 *     [--cam 2.4,1.9,-2.8] [--look 0,0.4,0] [--bg 0.039,0.059,0.110,1]
 *
 *   node motion/tools/unity-bridge/render-clip.mjs --job jobs/spincube.json   # data-driven
 *   node motion/tools/unity-bridge/render-clip.mjs --name spincube-unity --verify  # count frames
 *
 * Flags override --job values. Default job == the proven SpinCube_Test setup. The
 * default --bg matches the Remotion composition INK (#0a0f1c) so frames blend seamlessly.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..', '..', '..');
const APP_ROOT = join(REPO_ROOT, 'apps', 'claude-remotion');
const BRIDGE_ROOT = join(APP_ROOT, 'public', 'bridge');
const TMPL = join(HERE, 'render_clip.cs.tmpl');
const BUILD_DIR = join(HERE, '.build');

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const has = (k) => argv.includes(k);

const die = (msg) => { console.error('error: ' + msg); process.exit(2); };

// ---- job defaults (the proven SpinCube_Test setup) -------------------------
const DEFAULTS = {
  name: '',
  model: 'Assets/Models/SpinCube_Test/SpinCube_Test.fbx',
  clip: '',
  frames: 48,
  width: 512,
  height: 512,
  fov: 32,
  cam: [2.4, 1.9, -2.8],
  look: [0.0, 0.4, 0.0],
  bg: [0.039, 0.059, 0.110, 1.0], // == Remotion INK #0a0f1c
};

// ---- assemble the job: defaults <- --job file <- flags ---------------------
let job = { ...DEFAULTS };
const jobFile = arg('--job', '');
if (jobFile) {
  const p = resolve(jobFile);
  if (!existsSync(p)) die('job file not found: ' + p);
  try { job = { ...job, ...JSON.parse(readFileSync(p, 'utf8')) }; }
  catch (e) { die('bad job json: ' + e.message); }
}

const numList = (s) => s.split(',').map((x) => Number(x.trim()));
if (has('--name')) job.name = arg('--name');
if (has('--model')) job.model = arg('--model');
if (has('--clip')) job.clip = arg('--clip');
if (has('--frames')) job.frames = Number(arg('--frames'));
if (has('--size')) { const [w, h] = arg('--size').toLowerCase().split('x').map(Number); job.width = w; job.height = h; }
if (has('--fov')) job.fov = Number(arg('--fov'));
if (has('--cam')) job.cam = numList(arg('--cam'));
if (has('--look')) job.look = numList(arg('--look'));
if (has('--bg')) job.bg = numList(arg('--bg'));

if (!job.name) die('--name is required (output dir under public/bridge/, e.g. spincube-unity)');
const outDir = join(BRIDGE_ROOT, job.name);
const outDirFwd = outDir.replace(/\\/g, '/'); // C# gets forward slashes

// ---- --verify: just count the frames already rendered ----------------------
if (has('--verify')) {
  if (!existsSync(outDir)) die('no frames dir yet: ' + outDir);
  const frames = readdirSync(outDir).filter((f) => /^frame_\d{4}\.png$/.test(f)).sort();
  console.log(`frames in ${outDirFwd}: ${frames.length}` + (frames.length ? ` (${frames[0]} .. ${frames[frames.length - 1]})` : ''));
  process.exit(frames.length === Number(job.frames) ? 0 : 1);
}

// ---- validate + normalise --------------------------------------------------
if (!Number.isFinite(job.frames) || job.frames <= 0) die('frames must be a positive integer');
if (!Number.isFinite(job.width) || !Number.isFinite(job.height)) die('bad --size');
for (const [k, n] of [['cam', 3], ['look', 3]]) if (!Array.isArray(job[k]) || job[k].length < n) die(`${k} needs ${n} numbers`);
if (!Array.isArray(job.bg) || job.bg.length < 3) die('bg needs 3 or 4 numbers');
const bg = job.bg.length >= 4 ? job.bg : [...job.bg, 1.0];

// ---- render the C# from the template --------------------------------------
if (!existsSync(TMPL)) die('template missing: ' + TMPL);
const f = (n) => (Number.isInteger(n) ? n + '.0' : String(n)); // force float literals
const subs = {
  MODELPATH: job.model,
  CLIPNAME: job.clip || '',
  OUTDIR: outDirFwd,
  FRAMES: String(Math.trunc(job.frames)),
  WIDTH: String(Math.trunc(job.width)),
  HEIGHT: String(Math.trunc(job.height)),
  FOV: f(job.fov),
  CAMPX: f(job.cam[0]), CAMPY: f(job.cam[1]), CAMPZ: f(job.cam[2]),
  LOOKX: f(job.look[0]), LOOKY: f(job.look[1]), LOOKZ: f(job.look[2]),
  BGR: f(bg[0]), BGG: f(bg[1]), BGB: f(bg[2]), BGA: f(bg[3]),
};
let cs = readFileSync(TMPL, 'utf8');
for (const [k, v] of Object.entries(subs)) cs = cs.split('%%' + k + '%%').join(v);
const leftover = cs.match(/%%[A-Z]+%%/g);
if (leftover) die('unsubstituted tokens: ' + [...new Set(leftover)].join(', '));

mkdirSync(BUILD_DIR, { recursive: true });
mkdirSync(outDir, { recursive: true });
const genPath = join(BUILD_DIR, job.name + '.gen.cs');
writeFileSync(genPath, cs, 'utf8');

// ---- report ----------------------------------------------------------------
console.log('# unity-bridge render job');
console.log(`  model   : ${job.model}`);
console.log(`  clip    : ${job.clip || '(first found)'}`);
console.log(`  frames  : ${job.frames}   size: ${job.width}x${job.height}   fov: ${job.fov}`);
console.log(`  camera  : pos [${job.cam.join(', ')}]  look [${job.look.join(', ')}]`);
console.log(`  bg      : [${bg.join(', ')}]`);
console.log(`  out     : ${outDirFwd}`);
console.log(`  payload : ${genPath.replace(/\\/g, '/')}`);
console.log('');
console.log('# NEXT: run the payload inside the live Unity Editor via MCP:');
console.log('#   mcp__UnityMCP__execute_code  { compiler: "codedom", code: <contents of the payload above> }');
console.log('# then composite: register/point the Remotion BridgeSpinCube composite at engine="unity"');
console.log(`#   (frames land in public/bridge/${job.name}/ ; verify with --verify)`);
console.log('');
console.log('----- BEGIN C# PAYLOAD -----');
console.log(cs);
console.log('----- END C# PAYLOAD -----');
