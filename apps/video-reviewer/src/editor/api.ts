/**
 * The slot maker's data layer — `scripts/slotmaker-api.mjs` in apps/claude-remotion supplies it.
 *
 * One raw source, and the ranges kept from it. Frames are authoritative: a slot is `[in, out)` in
 * SOURCE frames, so it means the same thing to the player, to the cut step and to a composition.
 */

export type EditSource = {
  file: string;            // relative to apps/claude-remotion, served at /media/<file>
  original: string;        // where it was copied FROM (never touched)
  bytes: number;
  imported_at: string;
  fps: number;
  frames: number;
  duration_s: number;
  width: number;
  height: number;
  audio: boolean;
};

export type Slot = { id: string; label: string; in: number; out: number; note?: string };

export type EditDoc = {
  schema: 'slot_maker_v1';
  project: string;
  stem: string;
  source: EditSource;
  slots: Slot[];
  /** the cut points, as the row of pieces the page shows; slots are the kept pieces */
  pieces?: { in: number; out: number; keep: boolean }[];
  updated_at: string;
};

export type Recording = { name: string; path: string; bytes: number; mtime: number };
export type SourceSummary = {
  project: string; stem: string; source: EditSource; slots: number; kept_frames: number; updated_at: string;
};
export type StripStatus = { interval: number; expected: number; ready: number; done: boolean; error: string | null };

const json = async <T,>(url: string, init?: RequestInit): Promise<T> => {
  const r = await fetch(url, init);
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error || `${r.status} ${url}`);
  return body as T;
};
const post = <T,>(url: string, body: unknown) =>
  json<T>(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export const listRecordings = () => json<{ dir: string; files: Recording[] }>('/api/edit/recordings');
export const listSources = () => json<SourceSummary[]>('/api/edit/sources');
export const importRecording = (path: string, project: string) =>
  post<{ project: string; stem: string }>('/api/edit/import', { path, project });
export const getEdit = (p: string, s: string) => json<EditDoc>(`/api/edit/${p}/${s}`);
export const saveCut = (p: string, s: string, slots: Slot[], pieces: { in: number; out: number; keep: boolean }[]) =>
  post<{ ok: boolean; updated_at: string }>(`/api/edit/${p}/${s}`, { slots, pieces });
export const getStrip = (p: string, s: string) => json<StripStatus>(`/api/edit/${p}/${s}/strip`);
export const stripThumb = (p: string, s: string, n: number) => `/api/edit/${p}/${s}/strip/${n}.jpg`;
export const getPeaks = (p: string, s: string) =>
  json<{ per_s: number; data: string }>(`/api/edit/${p}/${s}/peaks`).then((j) => {
    const bin = atob(j.data || '');
    const a = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return { perS: j.per_s, data: a };
  });
export type CutJob = {
  state: 'idle' | 'running' | 'done' | 'failed';
  done?: number; total?: number; dir?: string; error?: string | null;
  files?: { file: string; abs: string; name: string; in: number; out: number; made: boolean; bytes?: number }[];
};
export const startCut = (p: string, s: string) => post<CutJob>(`/api/edit/${p}/${s}/cut`, {});
export const getCut = (p: string, s: string) => json<CutJob>(`/api/edit/${p}/${s}/cut`);
export const mediaUrl = (src: EditSource) => `/media/${src.file}`;

/** m:ss.ff at the source fps — the frame count, not a decimal, because frames are what get quoted. */
export const tc = (frame: number, fps: number) => {
  const f = Math.max(0, Math.round(frame));
  const fr = Math.round(fps);
  const s = Math.floor(f / fr);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  const ff = String(f % fr).padStart(2, '0');
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${ss}.${ff}`;
};
