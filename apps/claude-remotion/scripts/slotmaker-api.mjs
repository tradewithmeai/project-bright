/**
 * slotmaker-api.mjs — the SLOT MAKER's server half, mounted by serve-reviewer.mjs.
 *
 * Operator, 2026-09-28: *"I want to select clips from a longer video … the screengrabs will be very
 * long with very short snippets of useful footage."* The editor's first job is to load RAW footage (no
 * slots), scrub it, and break it down: mark, keep and remove ranges. The kept ranges become the slots.
 *
 *   GET  /api/edit/recordings              video files in the Screen Recordings folder
 *   GET  /api/edit/sources                 every source already brought into a project
 *   POST /api/edit/import {path, project}  COPY a recording into the project's originals, start its edit
 *   GET  /api/edit/:project/:stem          the edit file (source facts + slots)
 *   POST /api/edit/:project/:stem          save the slots (.bak kept of the previous save)
 *   GET  /api/edit/:project/:stem/strip    filmstrip progress; thumbs at …/strip/<n>.jpg
 *   GET  /api/edit/:project/:stem/peaks    waveform peaks (base64, one byte per bucket)
 *   POST /api/edit/:project/:stem/cut      cut every kept slot to its own mp4 (a background job)
 *   GET  /api/edit/:project/:stem/cut      that job's progress, and the files
 *
 * 🔴 THE ORIGINAL IS NEVER TOUCHED. Import COPIES the file into `public/assets/<project>/` (the
 * project's `source\`), because the Screen Recordings folder is outside the project and files outside
 * it have been lost before (CLAUDE.md: copy out of the media dump the moment it arrives). Nothing here
 * deletes or overwrites a recording.
 *
 * Frames are authoritative, as in every record: a slot is `[in, out)` in SOURCE frames.
 *
 * The edit file lives in the project's own folder — `studio/projects/<p>/edits/<stem>.slots.json` —
 * so it is part of the one-folder-per-project rule. NOT under `segments/` or `candidates/`, which
 * `files.mjs sweep` empties.
 *
 * The filmstrip and peaks are a CACHE (regenerable from the source) under the gitignored `out/`.
 */
import { spawn, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveFfmpeg, resolveFfprobe } from './ffmpeg-bin.mjs';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(APP, '..', '..');
const PROJECTS = join(REPO, 'studio', 'projects');
const MAP = join(PROJECTS, 'PROJECTS.json');
const SOURCE_ROOT = join(APP, 'public', 'assets');
const CACHE = join(APP, 'out', 'slotmaker-cache');
export const RECORDINGS = process.env.SCREEN_RECORDINGS_DIR || '';
const VIDEO_EXT = new Set(['.mp4', '.mov', '.mkv', '.webm']);
const SCHEMA = 'slot_maker_v1';

const FFMPEG = resolveFfmpeg();
const FFPROBE = resolveFfprobe();

const send = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const readBody = (req) => new Promise((ok, bad) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch (e) { bad(e); } });
});
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const editPath = (project, stem) => join(PROJECTS, project, 'edits', `${stem}.slots.json`);
const safeName = (s) => /^[a-z0-9_][a-z0-9._-]*$/i.test(s) && !s.includes("..");

/** ffprobe → the facts the edit needs. `nb_frames` is read from the container, not counted: counting
 *  decodes the whole file, which is minutes on an hour-long recording. */
function probe(file) {
  const j = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-print_format', 'json',
    '-show_entries', 'format=duration:stream=codec_type,width,height,r_frame_rate,nb_frames', file]).toString());
  const v = (j.streams || []).find((s) => s.codec_type === 'video');
  if (!v) throw new Error('no video stream');
  const [n, d] = String(v.r_frame_rate || '30/1').split('/').map(Number);
  const fps = d ? n / d : 30;
  const duration = Number(j.format?.duration || 0);
  const frames = Number(v.nb_frames) || Math.round(duration * fps);
  return { fps, frames, duration_s: duration, width: v.width, height: v.height,
    audio: (j.streams || []).some((s) => s.codec_type === 'audio') };
}

function listRecordings() {
  if (!existsSync(RECORDINGS)) return [];
  return readdirSync(RECORDINGS, { withFileTypes: true })
    .filter((e) => e.isFile() && VIDEO_EXT.has(extname(e.name).toLowerCase()))
    .map((e) => {
      const full = join(RECORDINGS, e.name);
      const st = statSync(full);
      return { name: e.name, path: full, bytes: st.size, mtime: st.mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
}

function listSources() {
  const out = [];
  if (!existsSync(PROJECTS)) return out;
  for (const project of readdirSync(PROJECTS)) {
    const dir = join(PROJECTS, project, 'edits');
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.slots.json')) continue;
      try {
        const doc = JSON.parse(readFileSync(join(dir, f), 'utf8'));
        out.push({ project, stem: f.replace(/\.slots\.json$/, ''), source: doc.source,
          slots: (doc.slots || []).length,
          kept_frames: (doc.slots || []).reduce((a, s) => a + (s.out - s.in), 0),
          updated_at: doc.updated_at });
      } catch { /* a malformed file is skipped, not fatal */ }
    }
  }
  return out.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
}

/** The project's originals folder, from the map. Import refuses a project the map does not know —
 *  a file copied into an unmapped folder is exactly the sprawl the one-folder rule exists to stop. */
function sourceDirFor(project) {
  const m = JSON.parse(readFileSync(MAP, 'utf8'));
  const p = m.projects?.[project];
  if (!p) throw new Error(`project "${project}" is not in PROJECTS.json — create it with projects.mjs new`);
  const d = (p.source || [])[0];
  if (!d) throw new Error(`project "${project}" has no originals folder in PROJECTS.json`);
  return join(SOURCE_ROOT, d);
}

function importRecording({ path, project }) {
  if (!path || !project) throw new Error('need {path, project}');
  const src = resolve(String(path).replace(/^"|"$/g, ''));
  if (!existsSync(src) || !statSync(src).isFile()) throw new Error(`no file at ${src}`);
  if (!VIDEO_EXT.has(extname(src).toLowerCase())) throw new Error('not a video file');
  const dir = sourceDirFor(project);
  mkdirSync(dir, { recursive: true });
  const st = statSync(src);
  const day = new Date(st.mtimeMs).toISOString().slice(0, 10);
  const stem = `${day}_${slug(basename(src, extname(src)))}`;
  const dest = join(dir, stem + extname(src).toLowerCase());
  // Copy once. A same-size file already there IS this recording; re-importing re-opens the edit.
  if (!existsSync(dest) || statSync(dest).size !== st.size) copyFileSync(src, dest);
  const ep = editPath(project, stem);
  if (!existsSync(ep)) {
    mkdirSync(dirname(ep), { recursive: true });
    const doc = {
      schema: SCHEMA, project, stem,
      source: { file: relative(APP, dest).split(sep).join('/'), original: src, bytes: st.size,
        imported_at: new Date().toISOString(), ...probe(dest) },
      slots: [], updated_at: new Date().toISOString(),
    };
    writeFileSync(ep, `${JSON.stringify(doc, null, 2)}\n`);
  }
  return { project, stem };
}

function saveEdit(project, stem, body) {
  const ep = editPath(project, stem);
  if (!existsSync(ep)) throw new Error('no such edit');
  const cur = JSON.parse(readFileSync(ep, 'utf8'));
  const slots = body.slots;
  if (!Array.isArray(slots)) throw new Error('slots must be an array');
  const max = cur.source.frames;
  for (const s of slots) {
    if (typeof s.id !== 'string' || !Number.isInteger(s.in) || !Number.isInteger(s.out)) {
      throw new Error('each slot needs a string id and integer in/out frames');
    }
    if (s.in < 0 || s.out > max || s.out <= s.in) throw new Error(`slot ${s.id}: [${s.in}, ${s.out}) is outside 0..${max} or empty`);
  }
  // PIECES: the cut points, as the row of pieces the operator clicks. They must tile the recording
  // exactly — end to end, no gaps, no overlaps — or the page would redraw a different cut on reload.
  let pieces = cur.pieces;
  if (body.pieces !== undefined) {
    if (!Array.isArray(body.pieces) || !body.pieces.length) throw new Error('pieces must be a non-empty array');
    let at = 0;
    for (const p of body.pieces) {
      if (p.in !== at || !Number.isInteger(p.out) || p.out <= p.in) throw new Error(`pieces must tile 0..${max} end to end (broke at ${at})`);
      at = p.out;
    }
    if (at !== max) throw new Error(`pieces end at ${at}, the recording at ${max}`);
    pieces = body.pieces.map((p) => ({ in: p.in, out: p.out, keep: !!p.keep }));
  }
  writeFileSync(`${ep}.bak`, readFileSync(ep));        // the previous save, always one step back
  const doc = { ...cur, ...(pieces ? { pieces } : {}), slots: slots.map((s) => ({ id: s.id, label: String(s.label || ''), in: s.in, out: s.out,
    ...(s.note ? { note: String(s.note) } : {}) })), updated_at: new Date().toISOString() };
  writeFileSync(ep, `${JSON.stringify(doc, null, 2)}\n`);
  return { ok: true, slots: doc.slots.length, updated_at: doc.updated_at };
}

// ── filmstrip ────────────────────────────────────────────────────────────────────────────────────
// ONE decode pass with `-r` as an output rate. The bundled ffmpeg has no `fps`/`select`/`tile`
// filters, and a seek per thumbnail both costs ~0.4s each and fails on this encoder's colour range —
// measured 2026-09-28: one pass made 47 thumbs of a 226s recording in 8.8s (~25x realtime). Thumbs
// appear on disk as the pass runs, so the strip fills in progressively.
const strips = new Map();   // key -> { interval, expected, done, error }

function stripInterval(duration) {
  // ~one thumb per 2s, never more than 900 of them (an hour at 4s), never less than 1s apart.
  return Math.max(1, Math.ceil(Math.max(2, duration / 900)));
}

function stripStatus(project, stem) {
  const doc = JSON.parse(readFileSync(editPath(project, stem), 'utf8'));
  const key = `${project}/${stem}`;
  const dir = join(CACHE, project, stem, 'strip');
  const interval = stripInterval(doc.source.duration_s);
  const expected = Math.max(1, Math.floor(doc.source.duration_s / interval));
  const count = () => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.jpg')).length : 0);
  let job = strips.get(key);
  if (!job) {
    const have = count();
    job = { interval, expected, done: have >= expected, error: null };
    strips.set(key, job);
    if (!job.done) {
      mkdirSync(dir, { recursive: true });
      const p = spawn(FFMPEG, ['-v', 'error', '-y', '-i', join(APP, doc.source.file), '-an',
        '-r', String(1 / interval), '-vf', 'scale=176:-2', '-q:v', '6', join(dir, '%05d.jpg')]);
      let err = '';
      p.stderr.on('data', (d) => { err += d; });
      p.on('close', (code) => { job.done = true; if (code !== 0) job.error = err.slice(-400); });
    }
  }
  return { interval, expected, ready: count(), done: job.done, error: job.error };
}

// ── waveform ─────────────────────────────────────────────────────────────────────────────────────
// Decoding an hour of audio in the browser is not viable, so peaks come from here: decode to an
// 8 kHz mono wav (the section-rms.py route — no s16le muxer in this build), max-abs per bucket, one
// byte each, base64. 0.3s for 226s of audio, measured.
const PEAKS_PER_S = 20;

function peaks(project, stem) {
  const doc = JSON.parse(readFileSync(editPath(project, stem), 'utf8'));
  const cache = join(CACHE, project, stem, 'peaks.json');
  if (existsSync(cache)) return readFileSync(cache, 'utf8');
  if (!doc.source.audio) return JSON.stringify({ per_s: PEAKS_PER_S, data: '' });
  mkdirSync(dirname(cache), { recursive: true });
  const wav = join(CACHE, project, stem, 'audio.wav');
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', join(APP, doc.source.file), '-vn', '-ac', '1', '-ar', '8000',
    '-c:a', 'pcm_s16le', wav]);
  const buf = readFileSync(wav);
  // find the data chunk rather than assuming a 44-byte header
  let off = 12;
  while (off < buf.length - 8 && buf.toString('ascii', off, off + 4) !== 'data') off += 8 + buf.readUInt32LE(off + 4);
  const start = off + 8;
  const samples = Math.floor((buf.length - start) / 2);
  const per = Math.max(1, Math.floor(8000 / PEAKS_PER_S));
  const out = Buffer.alloc(Math.ceil(samples / per));
  for (let b = 0; b < out.length; b++) {
    let m = 0;
    for (let i = b * per; i < Math.min(samples, (b + 1) * per); i++) {
      const v = Math.abs(buf.readInt16LE(start + i * 2));
      if (v > m) m = v;
    }
    out[b] = Math.min(255, Math.round((m / 32768) * 255));
  }
  const body = JSON.stringify({ per_s: PEAKS_PER_S, data: out.toString('base64') });
  writeFileSync(cache, body);
  return body;
}

// ── cutting the slots to files ───────────────────────────────────────────────────────────────────
// One mp4 per kept slot, into the project's MEDIA folder (`public/<media>/clips/`) so a composition can
// staticFile() it straight away. Re-encoded (libx264 crf 18, aac), because a stream copy can only start
// on a keyframe and screen recordings have keyframes seconds apart — the clip would start early.
// `-ss` before `-i` with a re-encode is frame-accurate in current ffmpeg; `-frames:v` pins the exact
// frame count so the file is exactly the slot.
//
// 🔴 NEVER OVERWRITES. The file name carries the frame range (`<stem>_clip01_f1199-1649.mp4`), so an
// unchanged slot is skipped as already made, and a changed one becomes a NEW file. Old clips from an
// earlier cut stay where they are — the operator deletes files, this tool does not.
const cuts = new Map();   // key -> { state, done, total, files[], error }

function mediaDirFor(project) {
  const m = JSON.parse(readFileSync(MAP, 'utf8'));
  const d = (m.projects?.[project]?.media || [])[0];
  if (!d) throw new Error(`project "${project}" has no media folder in PROJECTS.json — add one before cutting`);
  return join(APP, 'public', d, 'clips');
}

function startCut(project, stem) {
  const key = `${project}/${stem}`;
  const running = cuts.get(key);
  if (running?.state === 'running') return running;
  const doc = JSON.parse(readFileSync(editPath(project, stem), 'utf8'));
  const slots = [...(doc.slots || [])].sort((a, b) => a.in - b.in);
  if (!slots.length) throw new Error('nothing kept — keep at least one piece first');
  const dir = mediaDirFor(project);
  mkdirSync(dir, { recursive: true });
  const fps = doc.source.fps;
  const src = join(APP, doc.source.file);
  const job = { state: 'running', done: 0, total: slots.length, files: [], error: null, dir };
  cuts.set(key, job);
  (async () => {
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      const name = `${stem}_clip${String(i + 1).padStart(2, '0')}_f${s.in}-${s.out}.mp4`;
      const out = join(dir, name);
      const rel = relative(REPO, out).split(sep).join('/');
      if (existsSync(out) && statSync(out).size > 0) {
        job.files.push({ file: rel, abs: out, name, in: s.in, out: s.out, made: false }); job.done++; continue;
      }
      const tmp = `${out}.part.mp4`;
      const args = ['-v', 'error', '-y', '-ss', ((s.in) / fps).toFixed(6), '-i', src, '-frames:v', String(s.out - s.in),
        '-t', ((s.out - s.in) / fps).toFixed(6), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', tmp];
      const code = await new Promise((ok) => {
        const p = spawn(FFMPEG, args);
        let err = '';
        p.stderr.on('data', (d) => { err += d; });
        p.on('close', (c) => { if (c !== 0) job.error = err.slice(-400); ok(c); });
      });
      if (code !== 0) { job.state = 'failed'; return; }
      renameSync(tmp, out);
      job.files.push({ file: rel, abs: out, name, in: s.in, out: s.out, made: true, bytes: statSync(out).size });
      job.done++;
    }
    job.state = 'done';
  })();
  return job;
}

/** Returns true when it handled the request. */
export async function handleSlotmaker(req, res, path, sendFile) {
  if (!path.startsWith('/api/edit/')) return false;
  try {
    if (path === '/api/edit/recordings') { send(res, 200, { dir: RECORDINGS, files: listRecordings() }); return true; }
    if (path === '/api/edit/sources') { send(res, 200, listSources()); return true; }
    if (path === '/api/edit/import' && req.method === 'POST') { send(res, 200, importRecording(await readBody(req))); return true; }

    const m = /^\/api\/edit\/([^/]+)\/([^/]+)(\/.*)?$/.exec(path);
    if (!m || !safeName(m[1]) || !safeName(m[2])) { send(res, 404, { error: 'no such edit route' }); return true; }
    const [, project, stem, rest = ''] = m;
    if (!existsSync(editPath(project, stem))) { send(res, 404, { error: `no edit ${project}/${stem}` }); return true; }

    if (rest === '' && req.method === 'POST') { send(res, 200, saveEdit(project, stem, await readBody(req))); return true; }
    if (rest === '') { send(res, 200, readFileSync(editPath(project, stem), 'utf8')); return true; }
    if (rest === '/strip') { send(res, 200, stripStatus(project, stem)); return true; }
    const t = /^\/strip\/(\d{1,5})\.jpg$/.exec(rest);
    if (t) {
      const f = join(CACHE, project, stem, 'strip', `${t[1].padStart(5, '0')}.jpg`);
      if (!existsSync(f)) { send(res, 404, { error: 'not yet' }); return true; }
      sendFile(res, f); return true;
    }
    if (rest === '/peaks') { send(res, 200, peaks(project, stem)); return true; }
    if (rest === '/cut' && req.method === 'POST') { send(res, 200, startCut(project, stem)); return true; }
    if (rest === '/cut') { send(res, 200, cuts.get(`${project}/${stem}`) ?? { state: 'idle' }); return true; }
    send(res, 404, { error: 'no such edit route' });
  } catch (e) {
    send(res, 400, { error: String(e.message || e) });
  }
  return true;
}
