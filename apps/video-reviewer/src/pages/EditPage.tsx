import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { getCut, getEdit, getPeaks, getStrip, mediaUrl, saveCut, startCut, stripThumb, tc, type CutJob, type EditDoc, type StripStatus } from '../editor/api';
import { addCut, piecesFromSlots, removeCut, slotsOf, toggle, whole, type Piece } from '../editor/slots';
import { ACCENT, MARK, PASS } from '../editor/theme';
import { Timeline } from '../editor/Timeline';
import { Box, Btn, Dim, Frame, Key } from '../editor/ui';

/**
 * THE SLOT MAKER. Load a recording, scrub it, put in cut points, click the pieces worth keeping.
 *
 * Operator, 2026-09-28, on the first draft: *"this is way to complicated. i need to have a simple
 * method. load a video, scrub it and select cut points. keyboard cmds are not what i want."* So this
 * page is mouse-only and has three actions — scrub, cut, keep — plus undo.
 *
 * Saves as you go to `studio/projects/<p>/edits/<stem>.slots.json`: the pieces (the cut points) and
 * the slots (the kept pieces). Frames are authoritative.
 */
export function EditPage() {
  const { project = '', stem = '' } = useParams();
  const [doc, setDoc] = useState<EditDoc | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [pps, setPps] = useState(20);
  const [strip, setStrip] = useState<StripStatus | null>(null);
  const [peaks, setPeaks] = useState<{ perS: number; data: Uint8Array } | null>(null);
  const [saved, setSaved] = useState('');
  const [history, setHistory] = useState<Piece[][]>([]);
  const [dirty, setDirty] = useState(false);
  // PLAY CLIPS: play only the kept pieces, in order, jumping over everything else. No processing — the
  // player seeks from the end of one kept piece to the start of the next. Operator 2026-09-28:
  // "can we make the play button only play the selected segments … without processing the video?"
  const [clipsOnly, setClipsOnly] = useState(false);
  const [cut, setCut] = useState<CutJob | null>(null);
  const clipsRef = useRef<Piece[]>([]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const fitted = useRef(false);

  const fps = doc?.source.fps ?? 30;
  const frames = doc?.source.frames ?? 1;

  useEffect(() => {
    getEdit(project, stem).then((d) => {
      setDoc(d);
      setPieces(d.pieces?.length ? d.pieces : d.slots.length ? piecesFromSlots(d.slots, d.source.frames) : whole(d.source.frames));
    }).catch((e) => setErr(String(e.message || e)));
    getPeaks(project, stem).then(setPeaks).catch(() => setPeaks(null));
  }, [project, stem]);

  // the filmstrip builds in the background the first time a recording is opened
  useEffect(() => {
    let stop = false;
    let t: ReturnType<typeof setTimeout>;
    const poll = () => getStrip(project, stem).then((s) => { if (!stop) { setStrip(s); if (!s.done) t = setTimeout(poll, 1200); } })
      .catch(() => { if (!stop) t = setTimeout(poll, 3000); });
    poll();
    return () => { stop = true; clearTimeout(t); };
  }, [project, stem]);

  const fitPps = useCallback(() => (scrollerRef.current && doc ? (scrollerRef.current.clientWidth - 2) / doc.source.duration_s : 1), [doc]);
  useEffect(() => {
    if (!doc || fitted.current || !scrollerRef.current) return;
    fitted.current = true;
    const z = fitPps();
    requestAnimationFrame(() => setPps(z));
  }, [doc, fitPps]);

  // save shortly after every change
  useEffect(() => {
    if (!dirty) return undefined;
    const t = setTimeout(() => {
      setSaved('saving…');
      saveCut(project, stem, slotsOf(pieces), pieces)
        .then((r) => setSaved(`saved ${new Date(r.updated_at).toLocaleTimeString()}`))
        .catch((e) => setSaved(`NOT SAVED — ${e.message || e}`));
    }, 500);
    return () => clearTimeout(t);
  }, [pieces, dirty, project, stem]);

  // MAKE CLIP FILES: each kept piece → its own mp4 in the project's media folder. A server job; poll it.
  const makeFiles = async () => {
    try {
      setCut(await startCut(project, stem));
      const poll = async () => {
        const j = await getCut(project, stem);
        setCut(j);
        if (j.state === 'running') setTimeout(poll, 800);
      };
      setTimeout(poll, 800);
    } catch (e) { setCut({ state: 'failed', error: String((e as Error).message || e) }); }
  };

  const change = (next: Piece[]) => {
    if (next === pieces) return;
    setHistory((h) => [...h.slice(-199), pieces]);
    setDirty(true);
    setPieces(next);
  };
  const undo = () => {
    if (!history.length) return;
    setPieces(history[history.length - 1]);
    setHistory((h) => h.slice(0, -1));
    setDirty(true);
  };

  // playback: the playhead is read every animation frame so it moves smoothly
  const seek = useCallback((f: number) => {
    const c = Math.max(0, Math.min(frames - 1, Math.round(f)));
    if (videoRef.current) videoRef.current.currentTime = (c + 0.5) / fps;   // mid-frame, so the right frame shows
    setFrame(c);
  }, [fps, frames]);
  const play = () => {
    const v = videoRef.current;
    if (!v) return;
    setClipsOnly(false);
    if (v.paused) v.play(); else v.pause();
  };
  const playClips = () => {
    const v = videoRef.current;
    const kept = pieces.filter((p) => p.keep);
    if (!v || !kept.length) return;
    if (clipsOnly && !v.paused) { v.pause(); return; }
    const f = Math.floor(v.currentTime * fps);
    // carry on from here if the playhead is inside a clip, else start at the next clip (or the first)
    const inside = kept.find((p) => f >= p.in && f < p.out - 1);
    if (!inside) seek((kept.find((p) => p.in > f) ?? kept[0]).in);
    setClipsOnly(true);
    v.play();
  };
  useEffect(() => { clipsRef.current = pieces.filter((p) => p.keep); }, [pieces]);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v && !v.seeking) {
        const f = Math.floor(v.currentTime * fps + 1e-6);
        setFrame((old) => (old === f ? old : f));
        if (clipsOnly && !v.paused) {
          const kept = clipsRef.current;
          const cur = kept.findIndex((p) => f >= p.in && f < p.out);
          const next = cur >= 0 ? (f >= kept[cur].out - 1 ? kept[cur + 1] : null) : kept.find((p) => p.in > f);
          if (cur < 0 || f >= kept[cur].out - 1) {
            if (next) v.currentTime = (next.in + 0.5) / fps;
            else { v.pause(); setClipsOnly(false); }
          }
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [fps, clipsOnly]);

  const zoom = useCallback((next: number, anchorSec?: number) => {
    const el = scrollerRef.current;
    if (!el || !doc) return;
    const z = Math.max(fitPps(), Math.min(fps * 24, next));
    const anchor = anchorSec ?? frame / fps;
    const offset = anchor * pps - el.scrollLeft;
    setPps(z);
    requestAnimationFrame(() => { el.scrollLeft = Math.max(0, anchor * z - offset); });
  }, [doc, fitPps, fps, frame, pps]);

  if (err) return <Frame back="/edit"><p className="text-red-300 font-mono text-sm">{err}</p></Frame>;
  if (!doc) return <Frame back="/edit"><p className="text-white/40 font-mono text-sm">Loading…</p></Frame>;

  const clips = pieces.filter((p) => p.keep);
  const kept = clips.reduce((a, p) => a + p.out - p.in, 0);

  return (
    <Frame
      back="/edit"
      title={<span>{project} <span className="text-white/35 font-normal font-mono text-xs">/ {stem}</span></span>}
      right={
        <div className="flex items-center gap-4 font-mono text-xs">
          <span className="text-white/50">{clips.length} clips · <span style={{ color: ACCENT }}>{tc(kept, fps)}</span> kept</span>
          <span className={saved.startsWith('NOT') ? 'text-red-300' : 'text-white/30'}>{saved}</span>
        </div>
      }
    >
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_300px] gap-4">
        <section className="min-w-0">
          <div className="bg-black rounded border border-white/10 overflow-hidden flex justify-center">
            <video ref={videoRef} src={mediaUrl(doc.source)} preload="auto" onClick={play}
              onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
              className="block max-h-[58vh] w-auto max-w-full cursor-pointer" />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Btn colour={ACCENT} onClick={play}>{playing && !clipsOnly ? '❚❚  Pause' : '▶  Play'}</Btn>
            <Btn colour={PASS} onClick={playClips} disabled={!pieces.some((p) => p.keep)}>
              {playing && clipsOnly ? '❚❚  Pause' : '▶  Play clips'}
            </Btn>
            <span className="font-mono text-sm">
              <span style={{ color: ACCENT }}>{tc(frame, fps)}</span>
              <span className="text-white/30"> / {tc(frames, fps)}</span>
            </span>
            <Btn colour={MARK} onClick={() => change(addCut(pieces, frame))}>✂  Cut here</Btn>
            <Btn colour="#8b93a3" onClick={undo} disabled={!history.length}>Undo</Btn>
            <div className="ml-auto flex items-center gap-1 font-mono text-xs">
              <span className="text-white/35 mr-1">zoom</span>
              <Key onClick={() => zoom(pps / 2)}>−</Key>
              <Key onClick={() => zoom(fitPps())}>whole video</Key>
              <Key onClick={() => zoom(pps * 2)}>+</Key>
            </div>
          </div>
        </section>

        <aside className="xl:max-h-[calc(58vh+60px)] xl:overflow-y-auto">
          <Box label={`CLIPS · ${clips.length}`}>
            {!clips.length && (
              <Dim>Drag along the strip below to find a moment. Press ✂ Cut here at its start and at its end, then click the piece between the two cuts to keep it.</Dim>
            )}
            <div className="space-y-1">
              {clips.map((c, n) => (
                <button key={c.in} onClick={() => seek(c.in)}
                  className={`w-full text-left rounded px-2.5 py-1.5 border hover:border-[#22d3ee]/50 ${frame >= c.in && frame < c.out
                    ? 'border-[#22d3ee] bg-[#22d3ee]/10' : 'border-transparent bg-white/[0.03] hover:bg-white/[0.07]'}`}>
                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span className="text-white/40 w-5">{n + 1}</span>
                    <span className="text-white/70 flex-1">{tc(c.in, fps)} → {tc(c.out, fps)}</span>
                    <span style={{ color: ACCENT }}>{tc(c.out - c.in, fps)}</span>
                  </div>
                </button>
              ))}
            </div>
            {clips.length > 0 && (
              <div className="mt-3 pt-3 border-t border-white/10">
                <Btn colour={PASS} onClick={makeFiles} disabled={cut?.state === 'running' || saved === 'saving…'}>
                  {cut?.state === 'running' ? `Making ${cut.done}/${cut.total}…` : 'Make clip files'}
                </Btn>
                {cut?.state === 'failed' && <p className="mt-2 font-mono text-[10px] text-red-300 break-all">failed: {cut.error}</p>}
                {cut?.state === 'done' && (
                  <div className="mt-2 font-mono text-[10px] text-white/55 space-y-1">
                    <div style={{ color: PASS }}>{cut.files?.length} clip files ready{cut.files?.some((f) => !f.made) ? ' (unchanged ones were already made)' : ''}</div>
                    <div className="text-white/35">folder:</div>
                    <div className="break-all select-text text-white/75">{cut.dir}</div>
                    {cut.files?.map((f) => (
                      <div key={f.file} className="break-all select-text">{f.name}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Box>
          {strip && !strip.done && (
            <p className="mt-2 font-mono text-[10px]" style={{ color: MARK }}>building the filmstrip {strip.ready}/{strip.expected}…</p>
          )}
        </aside>
      </div>

      <div className="mt-3">
        <Timeline
          frames={frames} fps={fps} playhead={frame} pieces={pieces}
          strip={strip ? { interval: strip.interval, ready: strip.ready, url: (n) => stripThumb(project, stem, n) } : null}
          peaks={peaks} pps={pps} onZoom={zoom} onSeek={seek}
          onToggle={(i) => change(toggle(pieces, i))}
          onRemoveCut={(i) => change(removeCut(pieces, i))}
          follow={playing} scrollerRef={scrollerRef}
        />
        <p className="mt-2 font-mono text-[10px] text-white/30">
          drag along the strip to scrub · ✂ Cut here adds a cut at the red line · click a piece to keep it · × on a cut removes it · mouse wheel scrolls, ctrl + wheel zooms
        </p>
      </div>
    </Frame>
  );
}
