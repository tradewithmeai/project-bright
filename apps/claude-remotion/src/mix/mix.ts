/**
 * The mix contract — task #71, pass 1. See `studio/plans/MIXING_DESK_SCOPE.md`.
 *
 * 🔴 ONE MIX FILE, TWO CONSUMERS. The composition reads it to render; the desk reads it to preview.
 * Neither re-derives the other's numbers. If the desk keeps its own copy of the levels then the mix
 * you approved is not the mix that ships, and the failure is silent — it sounds right in the desk
 * and wrong in the file. `scripts/vo-budget.mjs` exists because that exact duplication put four days
 * of amputated voiceover on air.
 *
 * 🔴 THE MIX MAY ONLY CHANGE THINGS THAT CANNOT MOVE A VIDEO FRAME — gain, effects, and cue offsets.
 * That is what lets one rough render stand in for the picture across every mix iteration, which is
 * the entire reason the desk is worth building. The moment a mix value feeds a visual, the rough
 * render is stale and the preview is lying. Do not read this file from a visual component.
 *
 * ⚠️ Frames in this file are ABSOLUTE timeline frames. Remotion hands a `volume` callback frames
 * that are RELATIVE to the enclosing `<Sequence>`, so the reader converts. Authoring automation in
 * sequence-local frames would make every point move when a cue moves, which is the opposite of what
 * a mix wants.
 */

export type MixSchema = "mix_v1";

/**
 * One automation point.
 *
 * `ramp` decides how the level ARRIVES at this point, not how it leaves:
 *  - `true` (default) — linear from the previous point to this one.
 *  - `false` — hold the previous level, then jump on this frame.
 *
 * Both are ordinary. Ramps are what a bed under speech usually wants; an instant drop is what a hard
 * cut or a sudden silence wants, and the desk offers it without argument.
 */
export type MixPoint = {
  frame: number;
  gain: number;
  ramp?: boolean;
};

export type MixEffect = {
  /** `highpass` | `compress` | `limit` — baked by ffmpeg into a processed stem, never live. */
  type: string;
  /** Effect-specific settings, passed through to the bake step. */
  params?: Record<string, number | string>;
};

export type MixLane = {
  /** Stable id. The desk addresses lanes by this, so it must not be derived from a filename. */
  id: string;
  /** Path under `public/`, as `staticFile()` takes it. */
  stem: string;
  /** Absolute timeline frame this stem starts on. */
  cue: number;
  /** Length in frames, measured from the file — not estimated. */
  frames: number;
  /**
   * Channel count of the stem, measured with ffprobe.
   *
   * 🔴 LOAD-BEARING FOR THE DESK, NOT FOR THE RENDER. Remotion attenuates a MONO source by 3.01 dB
   * (an equal-power pan law) when it upmixes to a stereo output — measured, see
   * `src/templates/audio_sum_probe/`. Every voice stem we have is mono, so a desk that plays them
   * through Web Audio without the same law sits 3 dB loud on every voice lane. The render applies
   * this automatically; the desk has to be told.
   */
  channels: number;
  /** Constant gain, multiplied with the automation curve. 1 = unity. */
  gain: number;
  /** Automation in ABSOLUTE frames. Empty = flat at `gain`. */
  automation: MixPoint[];
  mute?: boolean;
  solo?: boolean;
  /** Baked before the render. Empty = the raw stem is used. */
  effects?: MixEffect[];
  /** Free text — why this lane sits where it does. Survives into the record. */
  note?: string;
};

export type Mix = {
  schema: MixSchema;
  /** The composition this mixes. A mix is not portable between cuts. */
  composition: string;
  fps: number;
  master: { gain: number; automation: MixPoint[] };
  lanes: MixLane[];
};

/**
 * Evaluate an automation curve at an absolute frame.
 *
 * Before the first point the curve holds the first point's gain; after the last it holds the last.
 * Clamping rather than extrapolating is deliberate — an extrapolated curve can go negative or above
 * unity off the ends of the authored range, which would be an inaudible-until-it-isn't bug.
 */
export const gainAt = (points: MixPoint[], frame: number): number => {
  if (points.length === 0) return 1;
  if (frame <= points[0].frame) return points[0].gain;

  const last = points[points.length - 1];
  if (frame >= last.frame) return last.gain;

  for (let i = 1; i < points.length; i++) {
    const b = points[i];
    if (frame > b.frame) continue;
    const a = points[i - 1];
    // A step holds the previous level right up to its own frame, then jumps.
    if (b.ramp === false) return a.gain;
    const span = b.frame - a.frame;
    if (span <= 0) return b.gain;
    return a.gain + ((b.gain - a.gain) * (frame - a.frame)) / span;
  }
  return last.gain;
};

/** True when any lane is soloed — every un-soloed lane is then silent. */
export const hasSolo = (mix: Mix): boolean => mix.lanes.some((l) => l.solo);

/**
 * The gain for one lane at one ABSOLUTE frame, with mute, solo and master folded in.
 *
 * ⚠️ Does NOT apply the mono pan law. The render applies that itself (see `MixLane.channels`), so
 * applying it here would double it. The desk calls this and then applies the law on top.
 */
export const laneGainAt = (mix: Mix, lane: MixLane, frame: number): number => {
  if (lane.mute) return 0;
  if (hasSolo(mix) && !lane.solo) return 0;
  return (
    lane.gain *
    gainAt(lane.automation, frame) *
    mix.master.gain *
    gainAt(mix.master.automation, frame)
  );
};

/**
 * The `volume` callback for a lane, ready to hand to `<Audio>`.
 *
 * Remotion passes SEQUENCE-RELATIVE frames, so this adds the lane's cue back to reach the absolute
 * frame the automation is authored in.
 */
export const laneVolume =
  (mix: Mix, lane: MixLane) =>
  (frameInSequence: number): number =>
    laneGainAt(mix, lane, lane.cue + frameInSequence);
