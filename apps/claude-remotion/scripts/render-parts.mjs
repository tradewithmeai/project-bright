#!/usr/bin/env node
/**
 * render-parts.mjs — render a long composition IN PARTS, re-rendering only the parts an edit changed, and join them.
 *
 *   node scripts/render-parts.mjs --sections <sections.json> --public <dir,dir> --out <final.mp4>
 *        [--record <VIDEO_RECORD.json>] [--only id,id [--keep-others]] [--force] [--seed <full.mp4>]
 *        [--exporter <scripts/x-timeline.ts> --out-prefix <out/x-draft> --version-prefix <draft> --finals-stem <v2-draft>]
 *
 * The last four tell the EDITOR how to rebuild the film itself (editor-films.mjs): they are stored in the record.
 *
 * --seed: fill MISSING parts by cutting them from a full render of the SAME code (e.g. the last whole-film render),
 * instead of rendering them. Only valid when nothing that draws the film has changed since that render.
 *
 * Operator, 2026-10-22: "this process is far too slow … render the video in sections and save a huge amount of time
 * with these smaller edits". Two things made every draft slow, and this fixes both:
 *
 *  1. EVERY RENDER COPIED ALL OF public/ (17 GB) into a temp bundle before drawing a frame — and twice filled C:. A
 *     film needs a few hundred MB of it. So the bundle is built ONCE per run from a LEAN public dir: the film's own
 *     folders, HARD-LINKED (real files, no copy, no symlink — Remotion's bundler cannot follow a link out of public/).
 *  2. EVERY SMALL EDIT RE-RENDERED THE WHOLE FILM. Now each part (one entry of the composition's own timeline, e.g. a
 *     chapter) is a file with a fingerprint; a part is only re-rendered when its fingerprint or length changes. The
 *     parts render MUTED; the audio (VO, music, stings — which cross part boundaries) is rendered once for the whole
 *     film, which is fast because no frames are drawn. The parts are joined without re-encoding and the audio muxed on.
 *
 * sections.json is written by the composition's own timeline exporter (e.g. scripts/hexteroids-timeline.ts):
 *   { "composition": "HexteroidsV2", "fps": 30, "sections": [{ "id": "ch4", "start": 3120, "frames": 1290, "fp": "…" }] }
 * Parts live in out/parts/<composition>/<id>.mp4 with a <id>.json beside each (its fingerprint and frame count).
 *
 * REVIEW: with --record, each part is also written WITH its slice of the film's audio to out/parts/<composition>/review/
 * and the record's `sections` are rewritten to point at them, so the reviewer (apps/video-reviewer, served by
 * serve-reviewer.mjs) lists the film part by part and takes a verdict on each. Earlier verdicts in the record are kept.
 */
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const FORCE = argv.includes('--force');
// fewer browser tabs = less memory (a render was repeatedly stopped for low memory on 2026-10-21)
const CONC = arg('--concurrency', '') ? Number(arg('--concurrency', '')) : null;
const SEED = arg('--seed', '') ? resolve(arg('--seed', '')) : null;
const KEEP = argv.includes('--keep-others');
const only = (arg('--only', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const spec = JSON.parse(readFileSync(resolve(arg('--sections', '')), 'utf8'));
const out = resolve(arg('--out', ''));
const recordPath = arg('--record', '') ? resolve(arg('--record', '')) : null;
const folders = (arg('--public', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
if (!spec.composition || !spec.sections?.length || !out || !folders.length) {
  console.error('usage: --sections <sections.json> --public <dir,dir> --out <final.mp4> [--only id,id] [--force]');
  process.exit(2);
}
const comp = spec.composition;
const t0 = Date.now();
const secs = (t) => `${((Date.now() - t) / 1000).toFixed(0)}s`;

// ── 1 · the lean public dir: hard links of the film's own folders ────────────────────────────────────────────────
const PUB = join(APP, 'public');
const LEAN = join(APP, 'out', 'lean-public', comp);
let linked = 0;
const mirror = (rel) => {
  const src = join(PUB, rel);
  const dst = join(LEAN, rel);
  if (statSync(src).isDirectory()) {
    mkdirSync(dst, { recursive: true });
    for (const e of readdirSync(src)) mirror(join(rel, e));
  } else if (!existsSync(dst) || statSync(dst).ino !== statSync(src).ino) {
    if (existsSync(dst)) return; // a different file of the same name: leave it, never delete (operator rule)
    linkSync(src, dst);
    linked++;
  }
};
// an entry is a folder, a file, or a folder/*.ext pattern (Tower Bridge's renders/ also holds 13 GB of Blender frames;
// only its .mp4s are the film's)
for (const f of folders) {
  const m = /^(.*)\/\*(\.[a-z0-9]+)$/i.exec(f);
  if (!m) { mirror(f); continue; }
  mkdirSync(join(LEAN, m[1]), { recursive: true });
  for (const e of readdirSync(join(PUB, m[1]))) if (e.toLowerCase().endsWith(m[2].toLowerCase())) mirror(`${m[1]}/${e}`);
}
console.log(`[parts] lean public: ${folders.join(', ')} (${linked} new links)`);

// ── 2 · one bundle for the whole run ─────────────────────────────────────────────────────────────────────────────
let t = Date.now();
const serveUrl = await bundle({ entryPoint: join(APP, 'src', 'index.ts'), publicDir: LEAN, outDir: join(APP, 'out', 'bundles', comp) });
console.log(`[parts] bundled in ${secs(t)}`);
const composition = await selectComposition({ serveUrl, id: comp });
const total = spec.sections.reduce((a, s) => a + s.frames, 0);
if (total !== composition.durationInFrames) {
  console.error(`[parts] sections cover ${total} frames but ${comp} is ${composition.durationInFrames}: re-run the timeline exporter`);
  process.exit(1);
}

// ── 3 · the parts that changed ───────────────────────────────────────────────────────────────────────────────────
const DIR = join(APP, 'out', 'parts', comp);
mkdirSync(DIR, { recursive: true });
// A part is two files: <id>.mp4 (video) and <id>.wav (its slice of the film's sound, exactly frames/fps long). The sound
// is rendered WITH the part's frames — collecting a film's audio costs a pass over every frame, so a separate whole-film
// audio render took 11½ minutes on 2026-10-22; with the frames it is free.
const fps = spec.fps || 30;
const fileOf = (id, ext) => join(DIR, `${id}.${ext}`);
// --keep-others (with --only): render ONLY the named parts and keep every other part as it is, re-stamping its
// fingerprint. For an edit to shared code that is known to touch only those parts (operator 2026-10-22, on a lab-only
// change: "dont render the full video again this time"). A kept part must already exist at the same length.
if (KEEP && only.length) {
  for (const s of spec.sections) {
    if (only.includes(s.id)) continue;
    const meta = fileOf(s.id, 'json');
    if (!existsSync(fileOf(s.id, 'mp4')) || !existsSync(fileOf(s.id, 'wav')) || !existsSync(meta)) { console.error(`[parts] --keep-others: ${s.id} has no part to keep`); process.exit(1); }
    const m = JSON.parse(readFileSync(meta, 'utf8'));
    if (m.frames !== s.frames) { console.error(`[parts] --keep-others: ${s.id} changed length (${m.frames} -> ${s.frames}); it must re-render`); process.exit(1); }
    if (m.fp !== s.fp) writeFileSync(meta, `${JSON.stringify({ ...m, fp: s.fp, kept: new Date().toISOString() })}\n`);
  }
}
const stale = spec.sections.filter((s) => {
  if (FORCE || only.includes(s.id)) return true;
  const meta = fileOf(s.id, 'json');
  if (!existsSync(fileOf(s.id, 'mp4')) || !existsSync(meta)) return true;
  const m = JSON.parse(readFileSync(meta, 'utf8'));
  return m.fp !== s.fp || m.frames !== s.frames || (!existsSync(fileOf(s.id, 'wav')) && !SEED);
});
// the sound alone, cut to the part's exact length (padded with silence if the source is short)
const wavFrom = (src, ss, s) => {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...(ss != null ? ['-ss', String(ss)] : []), '-i', src, '-vn', '-af', 'apad',
    '-t', String(s.frames / fps), '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', fileOf(s.id, 'wav')], { encoding: 'utf8' });
  if (r.status !== 0) { console.error(`[parts] sound for ${s.id} failed: ${r.stderr}`); process.exit(1); }
};
console.log(`[parts] ${stale.length} of ${spec.sections.length} parts to render: ${stale.map((s) => s.id).join(', ') || '(none)'}`);
for (const s of stale) {
  t = Date.now();
  const meta = { fp: s.fp, frames: s.frames, start: s.start, at: new Date().toISOString() };
  if (SEED) {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(s.start / fps), '-i', SEED, '-frames:v', String(s.frames), '-an',
      '-c:v', 'libx264', '-crf', '16', '-preset', 'fast', '-pix_fmt', 'yuv420p', fileOf(s.id, 'mp4')], { encoding: 'utf8' });
    if (r.status !== 0) { console.error(`[parts] seed ${s.id} failed: ${r.stderr}`); process.exit(1); }
    wavFrom(SEED, s.start / fps, s);
    writeFileSync(fileOf(s.id, 'json'), `${JSON.stringify({ ...meta, seeded: SEED })}\n`);
    console.log(`[parts] ${s.id.padEnd(8)} ${String(s.frames).padStart(5)}f  seeded ${secs(t)}`);
    continue;
  }
  const mkv = fileOf(s.id, 'mkv');   // h264 + uncompressed sound in one pass
  await renderMedia({ serveUrl, composition, codec: 'h264-mkv', outputLocation: mkv, frameRange: [s.start, s.start + s.frames - 1], overwrite: true,
    ...(CONC ? { concurrency: CONC } : {}) });
  const v = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', mkv, '-an', '-c:v', 'copy', '-movflags', '+faststart', fileOf(s.id, 'mp4')], { encoding: 'utf8' });
  if (v.status !== 0) { console.error(`[parts] ${s.id}: ${v.stderr}`); process.exit(1); }
  wavFrom(mkv, null, s);
  writeFileSync(fileOf(s.id, 'json'), `${JSON.stringify(meta)}\n`);
  console.log(`[parts] ${s.id.padEnd(8)} ${String(s.frames).padStart(5)}f  ${secs(t)}`);
}
// a seeded cache from before parts carried sound: cut the missing sound from the seed
for (const s of spec.sections) if (!existsSync(fileOf(s.id, 'wav')) && SEED) wavFrom(SEED, s.start / fps, s);

// ── 4 · join: the videos through the concat FILTER (parts can come from different encoders, which the concat demuxer
//   cannot mix), the sounds through the concat demuxer (identical PCM, so the joins are sample-exact) ─────────────────
t = Date.now();
const wl = fileOf('_sound', 'txt');
writeFileSync(wl, spec.sections.map((s) => `file '${fileOf(s.id, 'wav').replace(/\\/g, '/')}'`).join('\n') + '\n');
mkdirSync(dirname(out), { recursive: true });
const ins = spec.sections.flatMap((s) => ['-i', fileOf(s.id, 'mp4')]);
const n = spec.sections.length;
const graph = spec.sections.map((_, i) => `[${i}:v]`).join('') + `concat=n=${n}:v=1:a=0[v]`;
const ff = spawnSync('ffmpeg', ['-v', 'error', '-y', ...ins, '-f', 'concat', '-safe', '0', '-i', wl, '-filter_complex', graph,
  '-map', '[v]', '-map', `${n}:a`, '-c:v', 'libx264', '-crf', '16', '-preset', 'fast', '-pix_fmt', 'yuv420p', '-r', String(fps),
  '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart', out], { encoding: 'utf8' });
if (ff.status !== 0) { console.error(`[parts] join failed: ${ff.stderr}`); process.exit(1); }
const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', out], { encoding: 'utf8' });
const frames = parseInt(probe.stdout, 10);
console.log(`[parts] joined in ${secs(t)} → ${out}: ${frames} frames (${frames === total ? 'matches' : `EXPECTED ${total}`})`);

// ── 5 · the reviewer: each part with its own audio, and the record pointed at them ───────────────────────────────
if (recordPath) {
  const RV = join(DIR, 'review');
  mkdirSync(RV, { recursive: true });
  for (const s of spec.sections) {
    const f = join(RV, `${s.id}.mp4`);
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', fileOf(s.id, 'mp4'), '-i', fileOf(s.id, 'wav'),
      '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', f], { encoding: 'utf8' });
    if (r.status !== 0) console.error(`[parts] review copy of ${s.id} failed: ${r.stderr}`);
    // a still for the part's card and timeline block: its middle frame
    const jpg = join(RV, `${s.id}.jpg`);
    if (!existsSync(jpg) || stale.some((x) => x.id === s.id)) {
      spawnSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(s.frames / fps / 2), '-i', f, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', jpg]);
    }
  }
  const rec = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : {};
  const rel = (f) => f.slice(APP.length + 1).replace(/\\/g, '/');
  Object.assign(rec, {
    schema: rec.schema ?? 'video_record_v2', project: rec.project ?? spec.project, composition_id: comp,
    version: arg('--version', rec.version ?? null), fps, dimensions: { width: composition.width, height: composition.height },
    duration: { frames: total, seconds: +(total / fps).toFixed(3) },
    output: { file: out.startsWith(APP) ? rel(out) : out.replace(/\\/g, '/').replace(/^.*?studio\/output\//, 'studio/output/'), bytes: statSync(out).size, rendered: new Date().toISOString() },
    sections: spec.sections.map((s) => ({
      id: s.id, label: s.label ?? s.id, start: s.start, frames: s.frames, end: s.start + s.frames,
      seconds: { start: +(s.start / fps).toFixed(3), end: +((s.start + s.frames) / fps).toFixed(3), duration: +(s.frames / fps).toFixed(3) },
      render: { status: 'produced', file: rel(join(RV, `${s.id}.mp4`)), frames_declared: s.frames, frames_actual: s.frames,
        bytes: statSync(join(RV, `${s.id}.mp4`)).size, range: `${s.start}-${s.start + s.frames - 1}`, fp: s.fp,
        thumb: rel(join(RV, `${s.id}.jpg`)), at: new Date().toISOString(), rerendered: stale.some((x) => x.id === s.id) },
    })),
    sections_rendered: { at: new Date().toISOString(), dir: rel(RV), produced: spec.sections.length, of: spec.sections.length,
      this_run: { rendered: stale.map((x) => x.id) } },
    review: rec.review ?? [],
    // how the editor rebuilds this film (editor-films.mjs): its timeline exporter, its asset folders, and the names of the
    // next draft — recorded from this run's own arguments
    parts_build: arg('--exporter', '') ? {
      exporter: arg('--exporter', ''), public: folders, out_prefix: arg('--out-prefix', ''),
      version_prefix: arg('--version-prefix', 'v'), finals_stem: arg('--finals-stem', 'draft'),
    } : rec.parts_build,
  });
  writeFileSync(recordPath, `${JSON.stringify(rec, null, 2)}\n`);
  console.log(`[parts] reviewer: ${spec.sections.length} parts → ${recordPath}`);
}
console.log(`[parts] total ${secs(t0)}`);
process.exitCode = frames === total ? 0 : 1;
