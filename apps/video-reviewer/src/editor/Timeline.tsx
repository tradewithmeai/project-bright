import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Piece } from './slots';
import { ACCENT, HEAD, MARK } from './theme';

/**
 * ONE long recording on one track: drag along it to scrub, cut points drawn on it, the pieces between
 * them underneath — click a piece to keep it. Mouse only.
 *
 * ⚠️ EVERYTHING IS DRAWN FOR THE VISIBLE WINDOW ONLY. An hour at a deep zoom is over a million pixels
 * wide — no canvas holds that, and hundreds of <img> tags repainting on every scroll is what makes
 * long-footage editors feel broken. The inner div is full width so the scrollbar is honest; the
 * filmstrip, waveform and ruler render only what is on screen.
 */
type Props = {
  frames: number;
  fps: number;
  playhead: number;
  pieces: Piece[];
  strip: { interval: number; ready: number; url: (n: number) => string } | null;
  peaks: { perS: number; data: Uint8Array } | null;
  pps: number;                              // zoom: pixels per second
  onZoom: (pps: number, anchorSec?: number) => void;
  onSeek: (frame: number) => void;
  onToggle: (i: number) => void;
  onRemoveCut: (i: number) => void;         // the cut at the start of piece i
  follow: boolean;
  scrollerRef: React.RefObject<HTMLDivElement | null>;
};

const RULER = 20;
const STRIP = 64;
const WAVE = 36;
const LANE = 34;
const H = RULER + STRIP + WAVE + LANE;
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

export function Timeline({
  frames, fps, playhead, pieces, strip, peaks, pps, onZoom, onSeek, onToggle, onRemoveCut, follow, scrollerRef: scroller,
}: Props) {
  const waveRef = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState({ left: 0, width: 1200 });
  const scrubbing = useRef(false);

  const total = Math.max(1, (frames / fps) * pps);
  const xOf = (frame: number) => (frame / fps) * pps;
  const frameAt = (clientX: number) => {
    const el = scroller.current;
    if (!el) return 0;
    const x = clientX - el.getBoundingClientRect().left + el.scrollLeft;
    return Math.max(0, Math.min(frames - 1, Math.floor((x / pps) * fps)));
  };

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const upd = () => setView({ left: el.scrollLeft, width: el.clientWidth });
    upd();
    el.addEventListener('scroll', upd, { passive: true });
    const ro = new ResizeObserver(upd);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', upd); ro.disconnect(); };
  }, [scroller]);

  // keep the playhead on screen while playing
  useEffect(() => {
    const el = scroller.current;
    if (!el || !follow || scrubbing.current) return;
    const x = (playhead / fps) * pps;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - 24) el.scrollTo({ left: Math.max(0, x - el.clientWidth * 0.15) });
  }, [playhead, follow, fps, pps, scroller]);

  // mouse wheel scrolls along the recording; ctrl + wheel zooms at the cursor
  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const anchorSec = (e.clientX - el.getBoundingClientRect().left + el.scrollLeft) / pps;
        onZoom(pps * (e.deltaY < 0 ? 1.25 : 0.8), anchorSec);
      } else el.scrollBy({ left: e.deltaY + e.deltaX });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [onZoom, pps, scroller]);

  // waveform for the visible window, scaled to this file's loudest point (screen recordings are quiet)
  useEffect(() => {
    const c = waveRef.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.max(1, Math.floor(view.width * dpr));
    c.height = WAVE * dpr;
    const g = c.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, view.width, WAVE);
    if (!peaks?.data.length) return;
    const { perS, data } = peaks;
    let loud = 1;
    for (let i = 0; i < data.length; i++) if (data[i] > loud) loud = data[i];
    g.fillStyle = 'rgba(34,211,238,0.5)';
    for (let x = 0; x < view.width; x++) {
      const a = Math.floor(((view.left + x) / pps) * perS);
      const b = Math.min(data.length - 1, Math.floor(((view.left + x + 1) / pps) * perS));
      let m = 0;
      for (let i = a; i <= b; i++) if (data[i] > m) m = data[i];
      const h = (m / loud) * (WAVE - 4);
      g.fillRect(x, (WAVE - h) / 2, 1, Math.max(1, h));
    }
  }, [peaks, pps, view]);

  // scrub: press anywhere on the ruler / filmstrip / waveform and drag
  const scrub = {
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      (e.currentTarget as Element).setPointerCapture(e.pointerId);
      scrubbing.current = true;
      onSeek(frameAt(e.clientX));
    },
    onPointerMove: (e: React.PointerEvent) => { if (scrubbing.current) onSeek(frameAt(e.clientX)); },
    onPointerUp: (e: React.PointerEvent) => {
      scrubbing.current = false;
      try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* released */ }
    },
  };

  // ruler ticks, visible window only
  const ticks: { x: number; label: string }[] = [];
  const s0 = view.left / pps;
  const s1 = (view.left + view.width) / pps;
  const step = STEPS.find((s) => s * pps >= 80);
  if (step) {
    for (let s = Math.floor(s0 / step) * step; s <= s1; s += step) {
      const m = Math.floor(s / 60);
      ticks.push({ x: s * pps, label: m ? `${m}:${String(s % 60).padStart(2, '0')}` : `${s}s` });
    }
  } else {
    for (let s = Math.floor(s0 * 2) / 2; s <= s1; s += 0.5) ticks.push({ x: s * pps, label: `${s.toFixed(1)}s` });
  }

  // filmstrip cells: every k-th thumb so each drawn cell is at least ~70px wide
  const cells: { n: number; x: number; w: number }[] = [];
  if (strip && strip.ready > 0) {
    const cellPx = strip.interval * pps;
    const k = Math.max(1, Math.ceil(70 / cellPx));
    const w = cellPx * k;
    for (let i = Math.max(0, Math.floor(view.left / w) * k); i < strip.ready && i * cellPx < view.left + view.width; i += k) {
      cells.push({ n: i + 1, x: i * cellPx, w });
    }
  }

  return (
    <div className="rounded border border-white/10 bg-black/40 select-none">
      <div ref={scroller} className="slot-scroll overflow-x-auto overflow-y-hidden" style={{ height: H + 12 }}>
        <div className="relative" style={{ width: total, height: H }}>
          {/* ruler + filmstrip + waveform: the scrub surface */}
          <div className="absolute left-0 right-0 top-0 cursor-pointer" style={{ height: RULER + STRIP + WAVE }} {...scrub}>
            <div className="absolute left-0 right-0 top-0 border-b border-white/10" style={{ height: RULER }}>
              {ticks.map((t) => (
                <div key={t.x} className="absolute top-0" style={{ left: t.x }}>
                  <div className="w-px h-2 bg-white/25" />
                  <span className="absolute top-[7px] left-1 font-mono text-[10px] text-white/40 whitespace-nowrap">{t.label}</span>
                </div>
              ))}
            </div>
            <div className="absolute left-0 right-0 bg-white/[0.02]" style={{ top: RULER, height: STRIP }}>
              {cells.map((c) => (
                <img key={c.n} src={strip!.url(c.n)} alt="" draggable={false}
                  className="absolute top-0 object-cover border-r border-black/60" style={{ left: c.x, width: c.w, height: STRIP }} />
              ))}
            </div>
            <canvas ref={waveRef} className="absolute" style={{ left: view.left, top: RULER + STRIP, width: view.width, height: WAVE }} />
            {/* pieces not kept are dimmed on the picture too */}
            {pieces.map((pc) => (pc.keep ? null : (
              <div key={`d${pc.in}`} className="absolute bg-black/55 pointer-events-none"
                style={{ left: xOf(pc.in), width: xOf(pc.out) - xOf(pc.in), top: RULER, height: STRIP + WAVE }} />
            )))}
          </div>

          {/* the pieces: click to keep / drop */}
          <div className="absolute left-0 right-0" style={{ top: RULER + STRIP + WAVE, height: LANE }}>
            {pieces.map((pc, i) => {
              const x = xOf(pc.in);
              const w = xOf(pc.out) - x;
              return (
                <button key={`p${pc.in}`} onClick={() => onToggle(i)}
                  title={pc.keep ? 'kept — click to drop it' : 'click to keep this piece'}
                  className="absolute top-[4px] rounded-sm border text-left overflow-hidden"
                  style={{
                    left: x + 1, width: Math.max(2, w - 2), height: LANE - 8,
                    background: pc.keep ? `${ACCENT}40` : 'rgba(255,255,255,0.03)',
                    borderColor: pc.keep ? ACCENT : 'rgba(255,255,255,0.12)',
                  }}>
                  {w > 70 && (
                    <span className={`absolute left-2 top-[5px] font-mono text-[10px] whitespace-nowrap ${pc.keep ? 'text-white' : 'text-white/30'}`}>
                      {pc.keep ? 'KEEP' : 'click to keep'}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* cut points: a line through everything, with a × to remove it */}
          {pieces.slice(1).map((pc, j) => (
            <div key={`c${pc.in}`} className="absolute top-0" style={{ left: xOf(pc.in), height: H }}>
              <div className="absolute left-0 w-[2px] -translate-x-1/2 pointer-events-none"
                style={{ top: RULER, height: STRIP + WAVE + LANE, background: MARK }} />
              <button onClick={() => onRemoveCut(j + 1)} title="remove this cut"
                className="absolute -translate-x-1/2 top-[2px] w-4 h-4 rounded-full text-black text-[11px] leading-4 font-bold hover:bg-white"
                style={{ background: MARK }}>
                ×
              </button>
            </div>
          ))}

          {/* playhead */}
          <div className="absolute top-0 pointer-events-none" style={{ left: xOf(playhead), height: H }}>
            <div className="absolute left-0 w-px" style={{ height: H, background: HEAD, boxShadow: `0 0 6px ${HEAD}` }} />
          </div>
        </div>
      </div>
    </div>
  );
}
