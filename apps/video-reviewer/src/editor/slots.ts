import type { Slot } from './api';

/**
 * CUT POINTS AND PIECES — the whole model.
 *
 * Operator, 2026-09-28, on the first draft (marks, i/o, split, trim, a page of shortcuts): *"this is way
 * to complicated. i need to have a simple method. load a video, scrub it and select cut points.
 * keyboard cmds are not what i want."*
 *
 * So: the recording is a row of PIECES. A cut point splits a piece in two. Each piece is kept or not —
 * click to toggle. The kept pieces are the slots. Nothing else.
 *
 * A piece is `[in, out)` in source frames; the pieces always cover the recording end to end.
 * Everything starts NOT kept: these are long recordings with short useful snippets, so the operator
 * picks what to keep rather than what to throw away.
 */
export type Piece = { in: number; out: number; keep: boolean };

export const whole = (frames: number): Piece[] => [{ in: 0, out: frames, keep: false }];

/** Add a cut at `frame`. Both halves keep the state of the piece that was cut. */
export function addCut(pieces: Piece[], frame: number): Piece[] {
  const i = pieces.findIndex((p) => frame > p.in && frame < p.out);
  if (i < 0) return pieces;                      // on an existing cut, or at an end
  const p = pieces[i];
  const out = [...pieces];
  out.splice(i, 1, { ...p, out: frame }, { ...p, in: frame });
  return out;
}

/** Remove the cut at the boundary between piece i-1 and piece i. The merged piece is kept if either was. */
export function removeCut(pieces: Piece[], i: number): Piece[] {
  if (i <= 0 || i >= pieces.length) return pieces;
  const a = pieces[i - 1];
  const b = pieces[i];
  const out = [...pieces];
  out.splice(i - 1, 2, { in: a.in, out: b.out, keep: a.keep || b.keep });
  return out;
}

export const toggle = (pieces: Piece[], i: number): Piece[] =>
  pieces.map((p, j) => (j === i ? { ...p, keep: !p.keep } : p));

/** The kept pieces, as slots. Neighbouring kept pieces stay separate clips — a cut means a cut. */
export const slotsOf = (pieces: Piece[]): Slot[] =>
  pieces.filter((p) => p.keep).map((p, n) => ({ id: `s${String(n + 1).padStart(2, '0')}`, label: '', in: p.in, out: p.out }));

/** Rebuild pieces from saved slots (for an edit saved before pieces were stored). */
export function piecesFromSlots(slots: Slot[], frames: number): Piece[] {
  const sorted = [...slots].sort((a, b) => a.in - b.in);
  const out: Piece[] = [];
  let cur = 0;
  for (const s of sorted) {
    if (s.in < cur) continue;
    if (s.in > cur) out.push({ in: cur, out: s.in, keep: false });
    out.push({ in: s.in, out: s.out, keep: true });
    cur = s.out;
  }
  if (cur < frames) out.push({ in: cur, out: frames, keep: false });
  return out.length ? out : whole(frames);
}
