# The mixing desk

A local analogue-style console for mixing a Remotion film's audio **against the picture**, without
re-rendering between changes. Task #71. Scope and reasoning: `studio/plans/MIXING_DESK_SCOPE.md`.

```
cd apps/claude-remotion
node tools/mixdesk/server.mjs          # then open http://127.0.0.1:5056
```

Options: `--port 5056` · `--video out/socials_promo_v13.mp4` · `--mix src/mix/socials_promo.mix.json`
· `--sections <music-plan.json>`.

---

## What it is for

Audio iteration used to cost a full render per change. The desk plays a **rough render with its
picture muted** alongside the raw stems in Web Audio, so a fader move is heard immediately against
the film. One video render then serves every mix iteration.

That only works because the desk may change **nothing that can move a video frame** — gain, effects
and cue offsets only. The moment a mix value feeds a visual, the rough render is stale and the
preview is lying.

## The promise, and the three facts it rests on

**What you hear here is what will render.** Measured, not assumed — the probe is
`src/templates/audio_sum_probe/`, kept as a regression test:

1. **Remotion sums overlapping audio linearly.** Two distinct sources of identical content at the
   same gain measured **+6.02 dB** against a theoretical +6.02. Web Audio does the same arithmetic,
   so a gain graph predicts the render.
2. **A mono source loses 3.01 dB** to an equal-power pan law on the way to a stereo output. **Every
   voice stem is mono**, so the page applies that law per lane (`PAN_LAW`). Without it the desk sits
   3 dB loud on every voice and every level set here is wrong.
3. **Identical sources at the same offset are deduplicated**, not summed. A lane cannot be doubled by
   mounting the same file twice.

⚠️ **Re-run the probe if Remotion is ever upgraded.** All three would break silently.

⚠️ The gain maths in `index.html` (`gainAt` / `laneGainAt`) is a deliberate copy of `src/mix/mix.ts`.
If the two disagree, the desk is lying. A change to one is a change to both.

## Using it

| | |
|---|---|
| **Edit** | unlocks the faders. Locked by default — the desk is listened to more than it is changed, and a fader nudged while reaching for the transport is a mix altered by accident. |
| **Export** | writes the mix to disk (backing up first) and makes that the state Reset returns to. |
| **Reset** (per channel) / **Reset all** | back to the last exported state. Not a zero: zeroing would take the music bed to unity, far louder than it should sit. Reset all takes two presses. |
| **Cut / Solo** | as a desk. Solo mutes everything un-soloed. |
| **Scribble strip** | the tape above each fader. Click and type; it saves into the lane's `note`, which is what the video record wants anyway. |
| **Transport** | start · ◀◀5s · ◀1s · play · 1s▶ · 5s▶▶. Space, arrows (shift for 5s) and Home also work, so you can watch the picture. |
| **Scrub bar** | the cut's sections. Click to jump. Sections come from the music plan, which already is the EDL. |

**Channel view** (top right): the selected lane's waveform with its level curve over it. Click the
waveform to add a point, drag to move, shift-click for an instant change rather than a ramp,
right-click to remove. The view spans **that lane**, not the whole film — automation outside a stem's
own extent does nothing, and a 160-frame voice line inside a 3960-frame cut is unreadable at full
zoom.

**Meters are real.** Each channel has its own analyser, and a channel with signal in it lights up
while the rest sit back. It is metered rather than inferred from cue and length, because an in-range
indicator lights just as happily for a channel that is cut, soloed out, or silent.

## The files

| | |
|---|---|
| `src/mix/mix.ts` | the contract, and the gain maths the render uses |
| `src/mix/socials_promo.mix.json` | the mix itself — what the desk writes |
| `src/mix/socials.ts` | loads it, and **refuses to render if it disagrees with `vo.ts`** |
| `scripts/make-mix.mjs` | builds the lane facts by probing the stems. `--check` verifies them |
| `scripts/section-rms.py` | measures a track against the plan it was scored to |
| `tools/mixdesk/server.mjs` | serves the page, video, stems and mix. Serves only from inside the app directory |

## Not built yet

**Effects.** Remotion's `<Audio>` has no effects API — volume, playbackRate, toneFrequency and trim,
nothing more — so a high-pass, compressor or limiter has to be **baked by ffmpeg into a processed
stem** before the render sees it, with a cache keyed on the stem and its chain. Pass 4 in the scope.

**The A/B gate.** Mix something, render it, confirm the desk and the render agree. Until that passes,
the promise above is a well-measured prediction rather than a proven one.
