import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { importRecording, listRecordings, listSources, tc, type Recording, type SourceSummary } from '../editor/api';
import { ACCENT } from '../editor/theme';
import { Box, Btn, Frame } from '../editor/ui';

const mb = (b: number) => `${(b / 1e6).toFixed(b > 1e8 ? 0 : 1)} MB`;

/**
 * Load raw footage. Paste a path (how the operator hands files over) or pick from the Screen
 * Recordings folder. Either way the file is COPIED into the project's originals — the recording
 * itself is never moved or changed.
 */
export function EditListPage() {
  const nav = useNavigate();
  const [sources, setSources] = useState<SourceSummary[] | null>(null);
  const [recs, setRecs] = useState<{ dir: string; files: Recording[] } | null>(null);
  const [path, setPath] = useState('');
  const [project, setProject] = useState('jev');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    listSources().then(setSources).catch((e) => setErr(String(e.message || e)));
    listRecordings().then(setRecs).catch(() => setRecs({ dir: '', files: [] }));
  }, []);

  const open = async (p: string) => {
    setBusy(true); setErr(null);
    try {
      const r = await importRecording(p, project.trim());
      nav(`/edit/${r.project}/${r.stem}`);
    } catch (e) { setErr(String((e as Error).message || e)); setBusy(false); }
  };

  return (
    <Frame title="Slot maker" back="/">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] max-w-[1400px]">
        <div className="space-y-4">
          <Box label="LOAD RAW FOOTAGE">
            <div className="flex gap-2">
              <input value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && path.trim()) open(path.trim()); }}
                placeholder='paste a path, e.g. "C:\Videos\recording.mp4"'
                className="flex-1 bg-black/50 border border-white/10 rounded px-2 py-1.5 text-sm font-mono outline-none focus:border-[#22d3ee]" />
              <Btn colour={ACCENT} onClick={() => open(path.trim())} disabled={!path.trim() || busy}>{busy ? 'copying…' : 'open'}</Btn>
            </div>
            <div className="mt-2 flex items-center gap-2 font-mono text-[11px] text-white/40">
              project
              <input value={project} onChange={(e) => setProject(e.target.value)}
                className="w-40 bg-black/50 border border-white/10 rounded px-2 py-0.5 text-[11px] outline-none focus:border-[#22d3ee]" />
              <span className="text-white/25">the file is copied into this project's source folder</span>
            </div>
            {err && <p className="mt-2 font-mono text-[11px] text-red-300">{err}</p>}
          </Box>

          <Box label={`SCREEN RECORDINGS${recs?.dir ? ` · ${recs.dir}` : ''}`}>
            {!recs && <p className="text-white/40 text-sm">Loading…</p>}
            {recs && !recs.files.length && <p className="font-mono text-[11px] text-white/30">none found</p>}
            <div className="space-y-1 max-h-[52vh] overflow-y-auto pr-1">
              {recs?.files.map((f) => (
                <button key={f.path} onClick={() => open(f.path)} disabled={busy}
                  className="w-full text-left rounded px-3 py-2 bg-white/[0.03] hover:bg-white/[0.07] border border-transparent hover:border-[#22d3ee]/50 flex items-center gap-3">
                  <span className="font-mono text-[11px] text-white/75 truncate flex-1">{f.name}</span>
                  <span className="font-mono text-[10px] text-white/35">{mb(f.bytes)}</span>
                  <span className="font-mono text-[10px] text-white/30">{new Date(f.mtime).toLocaleString()}</span>
                </button>
              ))}
            </div>
          </Box>
        </div>

        <Box label="IN PROGRESS">
          {!sources && <p className="text-white/40 text-sm">Loading…</p>}
          {sources && !sources.length && <p className="font-mono text-[11px] text-white/30">nothing loaded yet</p>}
          <div className="space-y-1">
            {sources?.map((s) => (
              <Link key={`${s.project}/${s.stem}`} to={`/edit/${s.project}/${s.stem}`}
                className="block rounded px-3 py-2 bg-white/[0.03] hover:bg-white/[0.07] border border-transparent hover:border-[#22d3ee]/50">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-white/50">{s.project}</span>
                  <span className="font-mono text-[11px] text-white/80 truncate flex-1">{s.stem}</span>
                  <span className="font-mono text-[10px]" style={{ color: ACCENT }}>{s.slots} slots</span>
                </div>
                <div className="mt-1 font-mono text-[10px] text-white/35">
                  {tc(s.source.frames, s.source.fps)} source · {tc(s.kept_frames, s.source.fps)} kept · {s.source.width}×{s.source.height}
                </div>
              </Link>
            ))}
          </div>
        </Box>
      </div>
    </Frame>
  );
}
