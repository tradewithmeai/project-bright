/**
 * editor-films.mjs — FILMS in the editor (operator 2026-10-22: "i wanted to have each slot shown on a timeline as we had
 * it before … i want to be able to watch the video from start to finish in the editor").
 *
 * A film rendered in parts by render-parts.mjs is an editor project: its record (studio/projects/<p>/records/
 * VIDEO_RECORD.json) lists the parts, each part is a SLOT on the video-bright timeline/grid, and the joined film plays from
 * start to finish above it. Scope: studio/plans/EDITOR_PARTS_SCOPE.md.
 *
 *   parts                 = slots + their assets (the part's review mp4, a still for its card)
 *   approve / reject / comment on a slot = a pass / revise / note in the record's review[] — the same entries the
 *                           /review page writes, so the two screens always agree
 *   Re-render this part   = render-parts --only <part>, then the film is re-joined
 *   Rebuild / Save final  = re-export the timeline, render only the parts that changed, join; Final also copies the film
 *                           and its subtitles into the project's finals folder as the next draft
 *
 * A film's part lengths come from its script and code, so trims and reordering are ignored here (the page hides them).
 * Jobs live beside the record in records/editor-jobs.json.
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(APP, '..', '..');
const PROJECTS = join(REPO, 'studio', 'projects');
const MAP = join(PROJECTS, 'PROJECTS.json');
const now = () => new Date().toISOString();

export const filmId = (project) => {
  let h = 11;
  for (const c of `film:${project}`) h = (h * 31 + c.charCodeAt(0)) % 900000;
  return h + 1000;
};

/** Every project whose record has produced parts. */
export function films() {
  if (!existsSync(PROJECTS)) return [];
  const out = [];
  for (const project of readdirSync(PROJECTS)) {
    const rec = join(PROJECTS, project, 'records', 'VIDEO_RECORD.json');
    if (!existsSync(rec)) continue;
    try {
      const r = JSON.parse(readFileSync(rec, 'utf8'));
      if (!r.parts_build || !(r.sections || []).some((s) => s.render?.status === 'produced')) continue;
      out.push({ project, id: filmId(project), recordFile: rec, jobsFile: join(dirname(rec), 'editor-jobs.json') });
    } catch { /* an unreadable record is not a film */ }
  }
  return out;
}
export const filmById = (id) => films().find((f) => f.id === Number(id));

const rec = (f) => JSON.parse(readFileSync(f.recordFile, 'utf8'));
const saveRec = (f, r) => writeFileSync(f.recordFile, `${JSON.stringify(r, null, 2)}\n`);
const jobs = (f) => (existsSync(f.jobsFile) ? JSON.parse(readFileSync(f.jobsFile, 'utf8')) : []);
const saveJobs = (f, j) => writeFileSync(f.jobsFile, `${JSON.stringify(j, null, 2)}\n`);

const slotIdOf = (f, i) => f.id * 100 + i + 1;
const parts = (r) => r.sections || [];
// a part's status is its latest verdict: pass → approved, revise → rejected, nothing yet → ready for review
const statusOf = (r, sec) => {
  const v = [...(r.review || [])].reverse().find((x) => x.section === sec.id && ['pass', 'revise'].includes(x.verdict));
  // a verdict on an older version does not carry over to a part that has since been re-rendered
  if (v && sec.render?.rerendered && v.version !== r.version) return 'ready_for_review';
  return v?.verdict === 'pass' ? 'approved' : v?.verdict === 'revise' ? 'rejected' : 'ready_for_review';
};

export const filmProject = (f, r = rec(f)) => ({
  id: f.id, title: `${f.project} · ${r.version ?? 'film'}`, template_type: 'film_parts', status: 'draft', created_by: 1,
  company_slug: null, created_at: r.output?.rendered ?? now(), updated_at: r.output?.rendered ?? now(),
  slot_progress: { total: parts(r).length, briefed: parts(r).length },
  film: { file: r.output?.file ?? null, fps: r.fps, frames: r.duration?.frames ?? null, version: r.version ?? null },
});
const toSlot = (f, r, sec, i) => ({
  id: slotIdOf(f, i), project_id: f.id, slot_key: sec.id, slot_type: 'video', position: i + 1, role_label: sec.label ?? sec.id,
  max_duration_seconds: Math.round((sec.frames / r.fps) * 100) / 100, enabled: true, headline: sec.label ?? sec.id, description: null, notes: null,
  target_duration_seconds: null, source_mode: 'manual', selected_provider: null, status: statusOf(r, sec),
  selected_asset_id: slotIdOf(f, i), trim_start_seconds: null, trim_end_seconds: null, fit_mode: 'contain',
  render_status: sec.render?.rerendered ? 'rerendered' : 'ready', updated_at: sec.render?.at ?? r.output?.rendered ?? now(),
  start_seconds: sec.start / r.fps,
});
const toAsset = (f, r, sec, i) => ({
  id: slotIdOf(f, i), slot_id: slotIdOf(f, i), project_id: f.id, generation_run_id: null, asset_type: 'video', asset_role: 'selected',
  provider: null, file_path: sec.render?.file ?? null, thumbnail_path: sec.render?.thumb ?? null,
  width: r.dimensions?.width ?? 1920, height: r.dimensions?.height ?? 1080, duration_seconds: sec.frames / r.fps, source: 'manual',
  mime_type: 'video/mp4', file_size_bytes: sec.render?.bytes ?? 0, created_at: sec.render?.at ?? now(),
});
export function filmAsset(id) {
  const f = filmById(Math.floor(Number(id) / 100));
  if (!f) return null;
  const r = rec(f);
  const i = (Number(id) % 100) - 1;
  return parts(r)[i] ? toAsset(f, r, parts(r)[i], i) : null;
}
export function filmJob(id) {
  for (const f of films()) { const j = jobs(f).find((x) => x.id === Number(id)); if (j) return j; }
  return null;
}

// ── rebuilding: the film's own timeline exporter, then render-parts ─────────────────────────────────────────────────
function finalsDir(project) {
  const m = JSON.parse(readFileSync(MAP, 'utf8'));
  const d = (m.projects?.[project]?.finals || [])[0];
  if (!d) throw new Error(`project "${project}" has no finals folder in PROJECTS.json`);
  return join(REPO, 'studio', 'output', d);
}
function startBuild(f, mode, only = null) {
  const r = rec(f);
  const pb = r.parts_build;
  if (!pb?.exporter) throw new Error('this film was not rendered with an exporter recorded, so it cannot be rebuilt from here');
  const js = jobs(f);
  if (js.some((j) => j.status === 'rendering')) throw new Error('a render is already running');
  const n = (parseInt(String(r.version ?? '').replace(/\D/g, ''), 10) || 0) + 1;
  const version = `${pb.version_prefix ?? 'v'}${n}`;
  const base = `${pb.out_prefix}${n}`;
  const exp = `out/${basename(pb.exporter).replace(/\.ts$/, '.mjs')}`;
  const alias = '--alias:@remotion/google-fonts/Fredoka=./scripts/stub-font.ts --alias:@remotion/google-fonts/JetBrainsMono=./scripts/stub-font.ts';
  const cmd = [
    `npx esbuild ${pb.exporter} --bundle --platform=node --format=esm --log-level=error ${alias} --outfile=${exp}`,
    `node ${exp} ${base}`,
    `node scripts/render-parts.mjs --sections ${base}.sections.json --public ${pb.public.join(',')} --out ${base}.mp4 `
      + `--record "${f.recordFile}" --version ${version} --exporter ${pb.exporter} --out-prefix ${pb.out_prefix} `
      + `--version-prefix ${pb.version_prefix ?? 'v'} --finals-stem ${pb.finals_stem}${only ? ` --only ${only}` : ''}`,
  ].join(' && ');
  const job = { id: Date.now(), project_id: f.id, render_mode: mode, status: 'rendering', output_path: null, error_message: null,
    part: only, version, created_at: now(), updated_at: now() };
  saveJobs(f, [job, ...js]);
  const p = spawn(cmd, { cwd: APP, shell: true });
  let log = '';
  const keep = (d) => { log = (log + d).slice(-4000); };
  p.stdout.on('data', keep);
  p.stderr.on('data', keep);
  p.on('close', (code) => {
    const cur = jobs(f);
    const j = cur.find((x) => x.id === job.id);
    if (!j) return;
    j.updated_at = now();
    const mp4 = join(APP, `${base}.mp4`);
    if (code === 0 && existsSync(mp4)) {
      j.status = 'complete';
      j.output_path = `${base}.mp4`;
      j.log = log.split('\n').filter((l) => l.startsWith('[parts]')).slice(-30).join('\n');
      if (mode === 'final') {
        try {
          const dir = finalsDir(f.project);
          mkdirSync(dir, { recursive: true });
          const name = `${now().slice(0, 10)}_${f.project}_${pb.finals_stem}${n}`;
          copyFileSync(mp4, join(dir, `${name}.mp4`));
          if (existsSync(join(APP, `${base}.srt`))) copyFileSync(join(APP, `${base}.srt`), join(dir, `${name}.srt`));
          j.finals = join(dir, `${name}.mp4`);
        } catch (e) { j.error_message = `rendered, but not copied to finals: ${e.message}`; }
      }
    } else {
      j.status = 'failed';
      j.error_message = log.slice(-600);
    }
    saveJobs(f, cur);
  });
  return { job_id: job.id };
}

/** Requests under /api/projects/<film id>. Returns true when handled. */
export async function handleFilm(req, res, f, rest, send, readBody) {
  const M = req.method;
  const r = rec(f);
  if (rest === '' && M === 'GET') { send(res, 200, filmProject(f, r)); return true; }
  if (rest === '' && M === 'PATCH') { send(res, 200, filmProject(f, r)); return true; }
  if (['/submit', '/request-changes', '/approve-generation', '/approve-preview'].includes(rest)) { send(res, 200, { ok: true, status: 'draft' }); return true; }
  if (rest === '/slots' && M === 'GET') { send(res, 200, parts(r).map((s, i) => toSlot(f, r, s, i))); return true; }
  // comments: the record's review[] notes and verdicts, shown as the editor's event thread
  if (rest === '/events' && M === 'GET') {
    send(res, 200, (r.review || []).map((v, k) => {
      const i = parts(r).findIndex((s) => s.id === v.section);
      return { id: k + 1, project_id: f.id, slot_id: i >= 0 ? slotIdOf(f, i) : null, user_id: 1,
        action: v.verdict === 'pass' ? 'approve' : v.verdict === 'revise' ? 'reject' : 'comment',
        text: v.words || (v.verdict === 'pass' ? 'pass' : v.verdict === 'revise' ? 'revise' : ''), created_at: v.at, user_name: 'Operator', user_role: 'superadmin' };
    }));
    return true;
  }
  if (rest === '/events' && M === 'POST') {
    const b = await readBody(req);
    const i = parts(r).findIndex((_, k) => slotIdOf(f, k) === Number(b.slot_id));
    const v = { at: now(), version: r.version ?? null, section: i >= 0 ? parts(r)[i].id : null, verdict: 'note', words: String(b.text || ''), reviewer: 'operator' };
    r.review = [...(r.review || []), v];
    saveRec(f, r);
    send(res, 200, { id: r.review.length, project_id: f.id, slot_id: b.slot_id ?? null, user_id: 1, action: 'comment', text: v.words, created_at: v.at, user_name: 'Operator', user_role: 'superadmin' });
    return true;
  }
  if (rest === '/render-jobs' && M === 'GET') { send(res, 200, jobs(f)); return true; }
  if (rest === '/render-jobs' && M === 'POST') {
    const b = await readBody(req);
    send(res, 200, startBuild(f, b.render_mode === 'final' ? 'final' : 'preview')); return true;
  }
  const rj = /^\/render-jobs\/(\d+)$/.exec(rest);
  if (rj && M === 'DELETE') { saveJobs(f, jobs(f).filter((j) => j.id !== Number(rj[1]))); send(res, 200, { ok: true }); return true; }

  const sm = /^\/slots\/(\d+)(\/[a-z-]+)?$/.exec(rest);
  if (sm) {
    const i = parts(r).findIndex((_, k) => slotIdOf(f, k) === Number(sm[1]));
    if (i < 0) { send(res, 404, { error: 'no such part' }); return true; }
    const sec = parts(r)[i];
    const act = sm[2] || '';
    if (act === '/assets' && M === 'GET') { send(res, 200, [toAsset(f, r, sec, i)]); return true; }
    if (act === '/runs' && M === 'GET') { send(res, 200, []); return true; }
    if (act === '/rerender' && M === 'POST') { send(res, 200, startBuild(f, 'preview', sec.id)); return true; }
    if (act === '/approve' || act === '/reject') {
      const b = await readBody(req);
      r.review = [...(r.review || []), { at: now(), version: r.version ?? null, section: sec.id, verdict: act === '/approve' ? 'pass' : 'revise',
        words: String(b.text || ''), reviewer: 'operator' }];
      saveRec(f, r);
      send(res, 200, toSlot(f, r, sec, i)); return true;
    }
    // trims, reorder, on/off: a film's parts are its code, so nothing changes — the slot is returned as it is
    send(res, 200, toSlot(f, r, sec, i)); return true;
  }
  send(res, 404, { error: 'not available for a film yet' });
  return true;
}
