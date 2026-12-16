/**
 * editor-api.mjs — the data behind the reviewer's EDITOR (the video-bright project editor copied into
 * apps/video-reviewer: ProjectPage, StoryboardStrip, TimelineEditor, SlotPanel), mounted by
 * serve-reviewer.mjs.
 *
 * Operator, 2026-09-29: "we are using the review tool in project bright, this is actually an editor as
 * well … the reviewer is built from that code." The editor's pages are used AS THEY ARE; this file
 * answers the `/api/...` calls they make, from files instead of video-bright's SQLite database:
 *
 *   one slot-maker edit  = one editor PROJECT      (id is a stable number derived from project/stem)
 *   each clip file       = one SLOT + its ASSET    (public/<media>/clips/<stem>_clipNN_f<in>-<out>.mp4)
 *   trims, on/off, order = `studio/projects/<p>/edits/<stem>.editor.json`
 *   Generate Preview / Final = the SlotSequence composition → the project's finals folder
 *
 * FILMS rendered in parts are editor projects too (editor-films.mjs): each part a slot on the timeline, the whole film
 * playable from start to finish.
 *
 * There is one local user (the operator) and no login: the server binds to 127.0.0.1 only.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { filmAsset, filmById, filmJob, filmProject, films, handleFilm } from './editor-films.mjs';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(APP, '..', '..');
const PROJECTS = join(REPO, 'studio', 'projects');
const MAP = join(PROJECTS, 'PROJECTS.json');
const CACHE = join(APP, 'out', 'slotmaker-cache');

const USER = { id: 1, name: 'Operator', email: 'operator@local', role: 'superadmin' };
const now = () => new Date().toISOString();
const send = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
};
const readBody = (req) => new Promise((ok, bad) => {
  let b = '';
  req.on('data', (c) => { b += c; });
  req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch (e) { bad(e); } });
});
const posix = (p) => p.split(sep).join('/');

// A stable id per edit: the editor's routes are numeric (`/projects/:id`).
const idOf = (key) => {
  let h = 7;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) % 900000;
  return h + 1000;
};

/** Every slot-maker edit is an editor project. */
function edits() {
  const out = [];
  if (!existsSync(PROJECTS)) return out;
  for (const project of readdirSync(PROJECTS)) {
    const dir = join(PROJECTS, project, 'edits');
    if (!existsSync(dir) || project.startsWith('_')) continue;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.slots.json')) continue;
      const stem = f.replace(/\.slots\.json$/, '');
      out.push({ project, stem, id: idOf(`${project}/${stem}`), slotsFile: join(dir, f), editorFile: join(dir, `${stem}.editor.json`) });
    }
  }
  return out;
}
const byId = (id) => edits().find((e) => e.id === Number(id));

function clipsDir(project) {
  const m = JSON.parse(readFileSync(MAP, 'utf8'));
  const d = (m.projects?.[project]?.media || [])[0];
  return d ? join(APP, 'public', d, 'clips') : null;
}

/**
 * The editor state for one edit. Seeded from the clip files the slot maker made; a clip made later is
 * appended, a clip deleted from disk drops out. Trims are in SECONDS into the clip, as the editor
 * speaks — null means the whole clip.
 */
function load(e) {
  const src = JSON.parse(readFileSync(e.slotsFile, 'utf8'));
  const fps = src.source.fps;
  const dir = clipsDir(e.project);
  const files = dir && existsSync(dir)
    ? readdirSync(dir).filter((f) => f.startsWith(`${e.stem}_clip`) && f.endsWith('.mp4')).sort()
    : [];
  const st = existsSync(e.editorFile) ? JSON.parse(readFileSync(e.editorFile, 'utf8'))
    : { schema: 'editor_project_v1', project: e.project, stem: e.stem, title: `${e.project} · ${e.stem}`, slots: [], render_jobs: [], events: [] };
  let n = st.slots.reduce((a, s) => Math.max(a, s.n), 0);
  for (const f of files) {
    if (st.slots.some((s) => s.file === f)) continue;
    const m = /_f(\d+)-(\d+)\.mp4$/.exec(f);
    const frames = m ? Number(m[2]) - Number(m[1]) : 0;
    n += 1;
    st.slots.push({ n, file: f, frames, position: st.slots.length + 1, enabled: true, fit_mode: 'contain',
      trim_start_seconds: null, trim_end_seconds: null, status: 'approved', label: `Clip ${n}`, updated_at: now() });
  }
  st.slots = st.slots.filter((s) => files.includes(s.file));
  st.fps = fps;
  st.width = src.source.width;
  st.height = src.source.height;
  st.clipsRel = dir ? posix(relative(APP, dir)) : null;
  return st;
}
const save = (e, st) => writeFileSync(e.editorFile, `${JSON.stringify(st, null, 2)}\n`);

const slotId = (e, s) => e.id * 100 + s.n;
const toSlot = (e, st, s) => ({
  id: slotId(e, s), project_id: e.id, slot_key: `clip-${String(s.n).padStart(2, '0')}`, slot_type: 'video',
  position: s.position, role_label: s.label, max_duration_seconds: Math.ceil(s.frames / st.fps),
  enabled: s.enabled, headline: null, description: null, notes: null,
  target_duration_seconds: null, source_mode: 'manual', selected_provider: null,
  status: s.status, selected_asset_id: slotId(e, s),
  trim_start_seconds: s.trim_start_seconds, trim_end_seconds: s.trim_end_seconds,
  fit_mode: s.fit_mode, render_status: 'ready', updated_at: s.updated_at,
});
const toAsset = (e, st, s) => {
  const file = `${st.clipsRel}/${s.file}`;
  return {
    id: slotId(e, s), slot_id: slotId(e, s), project_id: e.id, generation_run_id: null, asset_type: 'video',
    asset_role: 'selected', provider: null, file_path: file, thumbnail_path: null,
    width: st.width, height: st.height, duration_seconds: s.frames / st.fps, source: 'manual',
    mime_type: 'video/mp4', file_size_bytes: statSync(join(APP, file)).size, created_at: s.updated_at,
  };
};
const toProject = (e, st) => ({
  id: e.id, title: st.title, template_type: 'flexible_cut_v2', status: 'draft', created_by: 1,
  company_slug: null, created_at: st.slots[0]?.updated_at ?? now(), updated_at: now(),
  slot_progress: { total: st.slots.length, briefed: st.slots.length },
});
const ordered = (st) => [...st.slots].sort((a, b) => a.position - b.position);

// ── render: Generate Preview / Final → the SlotSequence composition ─────────────────────────────
function finalsDir(project) {
  const m = JSON.parse(readFileSync(MAP, 'utf8'));
  const d = (m.projects?.[project]?.finals || [])[0];
  if (!d) throw new Error(`project "${project}" has no finals folder in PROJECTS.json`);
  return { dir: join(REPO, 'studio', 'output', d), rel: d };
}

function startRender(e, mode) {
  const st = load(e);
  if (st.render_jobs.some((j) => j.status === 'rendering' || j.status === 'queued')) throw new Error('a render is already running');
  const clips = ordered(st).filter((s) => s.enabled).map((s) => {
    const from = Math.round((s.trim_start_seconds ?? 0) * st.fps);
    const end = s.trim_end_seconds != null ? Math.round(s.trim_end_seconds * st.fps) : s.frames;
    return { src: `${st.clipsRel.replace(/^public\//, '')}/${s.file}`, from, frames: Math.max(1, end - from), label: s.label };
  });
  if (!clips.length) throw new Error('no enabled slots to render');
  const { dir, rel } = finalsDir(e.project);
  mkdirSync(dir, { recursive: true });
  const day = now().slice(0, 10);
  const base = `${day}_${e.project}_${e.stem.replace(/^\d{4}-\d{2}-\d{2}_/, '')}_${mode}`;
  let v = 1;
  while (existsSync(join(dir, `${base}-v${v}.mp4`))) v++;
  const name = `${base}-v${v}.mp4`;
  const out = join(dir, name);
  const propsFile = join(CACHE, e.project, e.stem, `editor-${mode}-v${v}.props.json`);
  mkdirSync(dirname(propsFile), { recursive: true });
  // 16:9 at the source's own shape — these are landscape screen recordings. A preview renders at half size.
  writeFileSync(propsFile, JSON.stringify({ clips, format: '169', bookends: null }, null, 2));
  const job = { id: Date.now(), project_id: e.id, render_mode: mode, status: 'rendering', output_path: null,
    error_message: null, created_at: now(), updated_at: now(), file: out };
  st.render_jobs.unshift(job);
  save(e, st);
  const args = ['remotion', 'render', 'SlotSequence', `"${out}"`, `"--props=${propsFile}"`];
  if (mode === 'preview') args.push('--scale=0.5');
  const p = spawn('npx', args, { cwd: APP, shell: true });
  let log = '';
  p.stdout.on('data', (d) => { log = (log + d).slice(-3000); });
  p.stderr.on('data', (d) => { log = (log + d).slice(-3000); });
  p.on('close', (code) => {
    const cur = load(e);
    const j = cur.render_jobs.find((x) => x.id === job.id);
    if (!j) return;
    j.updated_at = now();
    if (code === 0 && existsSync(out)) { j.status = 'complete'; j.output_path = `${rel}/${name}`; }
    else { j.status = 'failed'; j.error_message = log.slice(-400); }
    save(e, cur);
  });
  return { job_id: job.id };
}

/** Returns true when it handled the request. */
export async function handleEditor(req, res, path) {
  const M = req.method;
  try {
    if (path === '/api/auth/me') { send(res, 200, USER); return true; }
    if (path === '/api/auth/logout' || path === '/api/auth/login') { send(res, 200, { ok: true, user: USER }); return true; }
    if (path === '/api/providers' || path === '/api/scrapes' || path === '/api/brand-packs') { send(res, 200, []); return true; }
    if (path === '/api/projects' && M === 'GET') {
      send(res, 200, [...films().map((f) => filmProject(f)), ...edits().map((e) => toProject(e, load(e)))]); return true;
    }

    let m = /^\/api\/assets\/(\d+)$/.exec(path);
    if (m && filmById(Math.floor(Number(m[1]) / 100))) {
      const a = filmAsset(m[1]);
      send(res, a ? 200 : 404, a ?? { error: 'no such asset' }); return true;
    }
    if (m) {
      const e = byId(Math.floor(Number(m[1]) / 100));
      const st = e && load(e);
      const s = st?.slots.find((x) => slotId(e, x) === Number(m[1]));
      if (!s) { send(res, 404, { error: 'no such asset' }); return true; }
      send(res, 200, toAsset(e, st, s)); return true;
    }
    m = /^\/api\/render-jobs\/(\d+)$/.exec(path);
    if (m && filmJob(m[1])) { send(res, 200, filmJob(m[1])); return true; }
    if (m) {
      for (const e of edits()) { const j = load(e).render_jobs.find((x) => x.id === Number(m[1])); if (j) { send(res, 200, j); return true; } }
      send(res, 404, { error: 'no such job' }); return true;
    }

    m = /^\/api\/projects\/(\d+)(\/.*)?$/.exec(path);
    if (!m) return false;
    const film = filmById(m[1]);
    if (film) return handleFilm(req, res, film, m[2] || '', send, readBody);
    const e = byId(m[1]);
    if (!e) { send(res, 404, { error: 'no such project' }); return true; }
    const rest = m[2] || '';
    const st = load(e);

    if (rest === '' && M === 'GET') { save(e, st); send(res, 200, toProject(e, st)); return true; }
    if (rest === '' && M === 'PATCH') {
      const b = await readBody(req);
      if (typeof b.title === 'string' && b.title.trim()) st.title = b.title.trim();
      save(e, st); send(res, 200, toProject(e, st)); return true;
    }
    if (['/submit', '/request-changes', '/approve-generation', '/approve-preview'].includes(rest)) { send(res, 200, { ok: true, status: 'draft' }); return true; }
    if (rest === '/slots' && M === 'GET') { save(e, st); send(res, 200, ordered(st).map((s) => toSlot(e, st, s))); return true; }
    if (rest === '/events' && M === 'GET') { send(res, 200, st.events || []); return true; }
    if (rest === '/events' && M === 'POST') {
      const b = await readBody(req);
      const ev = { id: Date.now(), project_id: e.id, slot_id: b.slot_id ?? null, user_id: 1, action: 'comment',
        text: String(b.text || ''), created_at: now(), user_name: USER.name, user_role: USER.role };
      st.events = [...(st.events || []), ev];
      save(e, st); send(res, 200, ev); return true;
    }
    if (rest === '/render-jobs' && M === 'GET') { send(res, 200, st.render_jobs); return true; }
    if (rest === '/render-jobs' && M === 'POST') {
      const b = await readBody(req);
      send(res, 200, startRender(e, b.render_mode === 'final' ? 'final' : 'preview')); return true;
    }
    const rj = /^\/render-jobs\/(\d+)$/.exec(rest);
    if (rj && M === 'DELETE') {
      // removes the job from the list only — the rendered file is never deleted by this tool
      st.render_jobs = st.render_jobs.filter((j) => j.id !== Number(rj[1]));
      save(e, st); send(res, 200, { ok: true }); return true;
    }

    const sm = /^\/slots\/(\d+)(\/[a-z-]+)?(\/.*)?$/.exec(rest);
    if (sm) {
      const s = st.slots.find((x) => slotId(e, x) === Number(sm[1]));
      if (!s) { send(res, 404, { error: 'no such slot' }); return true; }
      const act = sm[2] || '';
      if (act === '' && M === 'PATCH') {
        const b = await readBody(req);
        const dur = s.frames / st.fps;
        const ts = b.trim_start_seconds !== undefined ? b.trim_start_seconds : s.trim_start_seconds;
        const te = b.trim_end_seconds !== undefined ? b.trim_end_seconds : s.trim_end_seconds;
        if ((ts != null && (ts < 0 || ts >= dur)) || (te != null && (te <= 0 || te > dur + 1e-6)) || (ts != null && te != null && ts >= te)) {
          send(res, 400, { error: `trim must sit inside the clip (0–${dur.toFixed(2)}s) with in before out` }); return true;
        }
        s.trim_start_seconds = ts; s.trim_end_seconds = te;
        if (typeof b.enabled === 'boolean') s.enabled = b.enabled;
        if (b.fit_mode === 'contain' || b.fit_mode === 'cover') s.fit_mode = b.fit_mode;
        if (typeof b.headline === 'string' && b.headline.trim()) s.label = b.headline.trim();
        s.updated_at = now();
        save(e, st); send(res, 200, toSlot(e, st, s)); return true;
      }
      if (act === '/assets' && M === 'GET') { send(res, 200, [toAsset(e, st, s)]); return true; }
      if (act === '/runs' && M === 'GET') { send(res, 200, []); return true; }
      if (act === '/approve') s.status = 'approved';
      else if (act === '/reject') s.status = 'rejected';
      else if (act === '/submit-for-review') s.status = 'ready_for_review';
      else if (act === '/select-asset' || act === '/deselect-asset') { /* one asset per slot: nothing to change */ }
      else { send(res, 404, { error: 'not available in this editor yet' }); return true; }
      s.updated_at = now();
      save(e, st); send(res, 200, toSlot(e, st, s)); return true;
    }
    send(res, 404, { error: 'not available in this editor yet' });
  } catch (err) { send(res, 400, { error: String(err.message || err) }); }
  return true;
}
