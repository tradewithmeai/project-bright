# The virtual mixing desk + the reviewer's editor role — Scope

> Task #71, commissioned 2026-08-16. Test subject: **the socials-studio promo**.
>
> The ask, verbatim: *"allow us to mix audio tracks, change effects on audio tracks and most
> importantly control the volume of audio tracks… we will need to work a new audio mixing step into
> the video production pipeline… we get a rough version and then we can programmatically control the
> audio as the video plays… this will need to work along with a view of the editor so that the user
> can view the video while making decisions and edits. I propose this becomes part of the reviewer
> function."*

---

## BUILD STATUS — 2026-08-16

| pass | state |
|---|---|
| **1 — the mix as data** | ✅ **DONE.** `src/mix/`, 21 lanes. Migration proved a no-op by byte-identical renders (same md5). Guard against `vo.ts` in place and negative-tested. |
| **2 — something to mix** | ◐ **PART DONE.** Music scored to the EDL and generated (131.97s against a 132.000s plan). Lane added at a flat bed level. **The section contour has not been drawn** — that is now a desk job, and the first real one. |
| **3 — the desk** | ✅ **DONE.** `tools/mixdesk/` — see its README. Channel strips, throw faders, cut/solo/reset, edit lock, metered channel highlighting, transport, section scrub bar, waveform + automation editor, export. |
| **4 — effects** | ✗ **NOT STARTED.** The bake step and its cache. |
| **5 — fold into the reviewer** | ✗ **NOT STARTED.** Operator's steer 2026-08-16: *"once complete we should fold this into the reviewer… perhaps it could be a dock in the UI."* Do it after the desk has been used to finish a real mix, not before. |

🔴 **M8, the A/B gate, is still open and it is the one that matters.** Mix something, render it,
confirm the desk and the render agree. Until it passes, "what you hear is what will render" is a
well-measured prediction rather than a proven fact.

---

## Headline (read first)

**Six findings, verified against the code this session. Two of them change the shape of the build.**

### 1. 🔴 Remotion cannot apply audio effects. This is the finding that defines the pipeline step.

The installed `remotion@4.0.454` `<Audio>` accepts exactly: `volume` (a function of frame),
`playbackRate`, `toneFrequency`, and trim
(`node_modules/remotion/dist/cjs/audio/props.d.ts:24,25,33`). There is **no EQ, no compressor, no
limiter, no reverb, no pan.** `@remotion/media` is absent by design.

So the three asks split cleanly, and they are not the same kind of work:

| ask | where it lives | cost to change |
|---|---|---|
| **control volume** | native — `volume` is already a frame function | free, no re-render needed |
| **mix tracks** | native — overlapping `<Audio>` sums | free |
| **change effects** | **NOT native.** ffmpeg must bake a processed stem BEFORE the render | a bake step + a cache |

The operator's instinct that "we will need to work a new audio mixing step into the pipeline" is
correct, and this is precisely what that step is: **effects are baked into stems; volume is not.**
Anyone who tries to put a compressor in the composition will find no API for it and will be tempted
to fake it with a volume curve, which is a different thing and will not sound the same.

### 2. 🔴 The desk needs no stems export, and no re-render to hear a change. This is the whole win.

The stems already exist as separate files (`public/assets/socials-studio-promo/vo/` — 22 mp3s) and
their positions already exist as data (`vo.ts` `VO_LINES`, each with `cue_s` and a **measured**
`dur_s`). So the desk can play the **rough mp4 with its audio muted**, plus the source stems in Web
Audio at their cue offsets, and **what you hear is what will render** — because a Web Audio
`GainNode` and a Remotion `volume` are the same linear multiplier over the same sample data.

That collapses the iteration loop from *change a number → re-render → watch* (minutes) to *drag a
fader → hear it* (instant), against the real picture. **That is what "this will now actually simplify
the work we do" means concretely**, and it is available without building an export step.

### 3. The boundary that makes this safe: the desk owns everything that cannot change a video frame.

Volume, effects, and cue offsets all change audio only. None of them moves a pixel. So **one video
render is reusable across every mix iteration**, and the desk can never produce a state the
composition disagrees with about the picture.

That is a principled line, not a convenience: the moment the desk can move a `<Sequence>` that a
visual reads from, the rough render is stale and the WYSIWYG guarantee is gone. Draw it here and it
holds.

### 4. 🔴 One mix file, two consumers — share or hard-assert, never re-derive.

The desk's preview and the render **must read the same data**. If the desk keeps its own copy of the
levels, the mix you approved is not the mix that ships, and the failure is silent — it sounds right
in the desk and wrong in the file.

This is not hypothetical. `scripts/vo-budget.mjs:1-37` documents **four days of amputated voiceover
on air** caused by exactly this duplication, and `:98-121` `assertMatchesTokens()` is the house guard
pattern for it. Reuse that pattern; do not invent a second one.

### 5. The socials promo is the right test subject, and it dissolves the reason this was deferred.

`EDITOR_REVIEWER_SCOPE.md` pushed the mixing desk to "pass 3" on two locked constraints: **ai_top5
only** (constraint 1) and **the daily edition must never be stopped by this work** (constraint 4,
because `/top5render` runs unattended). The promo is on neither footing — it is a one-off, hand-driven
cut with no scheduler attached. **The blocking risk simply is not present**, which is why the
operator's choice of test subject is the right one and not merely convenient.

It is also the *least mixed* video we have, so it exercises the desk rather than tolerating it:

- 22 VO stems, all playing at **flat `volume` default 1.0** (`SocialsPromo.tsx:138-140`)
- **no music at all** — no `music.mp3` anywhere under the promo's asset tree
- **no ducking**, no bed, no master

Compare the two videos that have been mixed by hand — Splitfire (constant 0.6 bed × `duckAt`) and
BangBop (`GAME_AUDIO_GAIN` × edge ramps × speech duck). Those two are where the house mix idiom was
learned, and they are what the desk must be able to express. The promo is where it gets used.

### 6. Write-back is already solved, twice, and neither solution should be rebuilt.

socials-studio runs a Flask bridge on `127.0.0.1:5055` with a `POST /report` route
(`socials-studio/server.py:22-123`), and `post_reviewer.html` is a working 1,366-line local review
surface. Whatever hosts the desk should copy that serving pattern — a tiny local server, file-derived
state, never-break reads (`BACKLOT_REVIEWER_BORROW.md:36-45`) — rather than deriving a new one.

---

### 7. 🔴 The desk is the missing control layer for gen-AI music. This is its first real job.

Operator, 2026-08-16: *"we are going to create a track using ElevenLabs and then use the mixing desk
to fix the omissions in the controls in ElevenLabs music generation. There were no volume controls
for example and this made our video production limited."*

This is not a nice-to-have framing — it names a **documented, twice-verified** failure. The
`edl-scored-music` skill records that ElevenLabs honours section *timing* almost exactly (a 35,200 ms
plan produced a 35.24 s track with the drop at 8.000 s) but **ignores section dynamics**: a section
written as "suddenly much quieter / stripped" came back as the **loudest** section of the track
(−10.8 dB RMS against −12.8 for the drop). Outro decay was inconsistent across regenerations. The
skill's own conclusion was *"do not fight this with regens — enforce the loudness contour in the
composition mix."*

Until now that enforcement has been hand-written constants in a tokens file, per video. **The desk is
the general answer**: generate for structure, which the API is good at, then draw the dynamics, which
it cannot do. That makes the desk a companion to every future generated track, not a one-off fix for
this promo.

**Ramps and instant drops are both first-class.** Operator, on an earlier draft of this document that
tried to make the instant drop an exception: *"it will be nice to have the controlled gains but we
also need to be able to drop volume in an instant if required."* The Splitfire verdict that rejected
a per-section gain envelope was about **that** envelope sounding artificial, not a general law
against stepping a level — reading it as one was over-generalising a single verdict into a rule.
An automation point therefore carries a `ramp` flag, both values are ordinary, and the desk offers
both without editorialising.

---

## Locked constraints (scope to these; do not re-litigate)

1. **The socials promo only, for v1.** ai_top5 is explicitly out — it is the one video on an
   unattended schedule, and `EDITOR_REVIEWER_SCOPE.md` constraint 4 still stands. Generalising to
   other templates is the known scope trap.
2. **The desk may change audio only.** Volume, effects, cue offsets. It may not move a visual
   `<Sequence>`, edit the cut, or re-render the picture. See headline 3.
3. **One mix file, two consumers** (headline 4). The composition reads it; the desk writes it;
   nothing re-derives it.
4. **The composition stays canonical.** The deliverable mp4 is produced by a Remotion render reading
   the mix file — never by an ffmpeg remux, however tempting. See "The remux trap" below.
5. **Determinism holds.** Every level in the mix file resolves to a frame-derived `interpolate` in
   the composition. No clock, no random, so `video-checks.cjs` still passes.
6. **Effects are baked and cached.** A bake that re-runs on every render is a tax on every render.
7. **The desk never publishes and never signs off.** Sign-off stays where it is, in socials-studio's
   `pending_review`. The reviewer surfaces and now edits the mix; the human still approves in the
   existing place.

---

## The architecture

```
  stems (existing mp3s)  ─┬─►  effects bake (ffmpeg, cached)  ─►  processed stems
                          │                                            │
  mix.json  ◄──── the desk (Web Audio, plays rough mp4 muted)          │
      │                        ▲                                       │
      │                        └── hears the SAME gain the render applies
      ▼                                                                ▼
  the composition (reads mix.json)  ─────────────────────────►  final Remotion render
```

**`mix.json` — the one artifact.** Per lane: the stem, its cue, a gain automation curve (an array of
`{frame, gain}` points, linear-interpolated — the same piecewise-linear shape `duckAt` already uses,
just externalised), an optional effect chain, and mute/solo. Plus a master lane.

**Why an automation curve and not a compressor.** A compressor in the desk would produce a mix the
render cannot reproduce, since the composition has only `volume`. Automation is exactly expressible on
both sides. If dynamics are genuinely needed they are baked into the stem, where both sides then see
the same audio. This is the same reasoning `EDITOR_REVIEWER_SCOPE.md:148` reached independently.

### The remux trap

It will be obvious, once the desk works, that you could take the already-rendered video stream, build
the audio from the stems, and mux them in seconds — no Remotion render at all. **Use that for
iteration if you like; do not ship it.** A deliverable whose audio was never produced by the
composition breaks the provenance the media-records rule exists to guarantee, and the record's
"reproduce with these commands" section would be a lie. Final render goes through Remotion. If the
remux path is used at all, add a check that the two agree.

---

## Per-item verdicts

### NOW

| Item | Why load-bearing |
|---|---|
| **`mix.json` schema + a `useMix()` reader in the composition** | Everything else consumes it. Must land before anything writes it. |
| **Migrate the promo's 22 VO lines onto it** | They are flat 1.0 today; this is the first thing the desk will change. Proves the reader against a real cut. |
| **Music for the promo** | There is none. The desk has almost nothing to mix without a bed, and ducking is the single most valuable thing it does. Use `edl-scored-music` — the promo is 66 bars at 120 BPM, frame-clean at 15f/beat. |
| **The desk surface** | Rough mp4 muted + stems in Web Audio + waveform lanes + draggable automation + mute/solo. |
| **The `assertMatchesMix()` guard** | Copied from `vo-budget.mjs:98-121`. Without it, headline 4 is a comment rather than a constraint. |
| **The effects bake step + cache** | The only way "change effects" exists at all (headline 1). Hash `(stem, chain)` → cached file. |

### DEFER

| Item | Why |
|---|---|
| **Generalising to ai_top5 / other templates** | Constraint 1. Do it after the promo ships with a desk-authored mix, not before. |
| **Per-lane pan, reverb, creative effects** | v1's effect set should be the three that fix faults we have actually hit: high-pass on VO (rumble), gentle compression on VO (consistency), a master limiter. |
| **Waveform-accurate stem rendering in the desk** | Peaks are enough to place a fade. Full waveform decode of 22 stems is a performance problem to solve only if the peaks prove insufficient. |
| **Auto-ducking / sidechain detection** | Manual automation first. An auto-duck that guesses wrong is worse than a curve you drew, and we already know the shipped duck values (0.55 / 8f / 14f). |
| **The reviewer's non-audio editing powers** | See below — deliberately staged. |
| **Replacing the hand-written mixes in Splitfire/BangBop** | They work and they are signed off. Migrate them only if the desk earns it. |

### NO-CHANGE

| Item | Why |
|---|---|
| **`apps/video-bright-mvp`** | DORMANT. `EDITOR_REVIEWER_SCOPE.md` NO-CHANGE stands — copy nothing, import nothing. |
| **Sign-off location** | Stays in socials-studio `pending_review`. Constraint 7. |
| **The cut, the tempo, the caption timing** | Owned by `video-tempo` and the composition. The desk consumes the timeline; it does not author one. |
| **`/top5render` and the daily pipeline** | Untouched by v1. |

---

## The reviewer's editor role (the second ask)

The prior decision was **review-only, no editing**, and it had a stated reason worth quoting because
it is still right: *capture clean review passes before giving edit power, or what-the-human-changed
conflates with what-the-system-produced* (`EDITOR_REVIEW_STAGE_PLAN.md:62-63, 141-144`).

**The mix is the correct first exception, and the reasoning is specific rather than convenient.** A
mix edit is (a) non-destructive — the stems are untouched, (b) *completely* described by one data
file, so what the human changed is legible as a diff, (c) reversible by deleting the file, and (d)
incapable of changing a frame. None of that is true of a cut edit. So the conflation the freeze
exists to prevent does not arise.

Staged, in order, each stage gated on the previous being used in anger:

| stage | the reviewer can… | why it is safe |
|---|---|---|
| **0 — today** | watch, seek by section | already the plan |
| **1 — this build** | edit the **mix** | audio-only, one data file, no frame changes |
| **2 — next** | re-cue audio (move a VO line) | still audio-only, but it can collide with a visual beat, so it needs the beat grid visible |
| **3 — later** | trim clip in/out points | first stage that changes the picture; needs a re-render and a stale-preview indicator |
| **4 — much later** | re-order sections | changes every downstream frame number; needs the record to regenerate |

Stages 3 and 4 are named so the shape is visible, **not** commissioned. Stage 1 is this build.

---

## Dependency-ordered build sequence

**Pass 1 — make the mix a data structure (no UI at all)**

- **M1.** Define `mix.json` and write the promo's current state into it by hand: 22 VO lanes at 1.0.
- **M2.** `useMix()` in the composition, replacing the inline `<Audio volume>` defaults. Render.
  **The output must be audibly identical to today's** — that is the migration's only acceptance test.
- **M3.** `assertMatchesMix()` guard, per `vo-budget.mjs:98-121`.

**Pass 2 — give it something to mix**

- **M4.** Score music to the promo's EDL (`edl-scored-music`; 120 BPM, 15f/beat, 66 bars). Operator
  auditions before anything is built on it — the house rule.
- **M5.** Add the music lane and a hand-written duck to `mix.json`. Confirm the reader handles a
  lane with automation, not just a flat gain.

**Pass 3 — the desk**

- **M6.** Rough render of the promo, once. This is the picture every mix iteration plays against.
- **M7.** The surface: video element (muted) + Web Audio graph + lanes + automation + mute/solo,
  writing `mix.json`. Serve it the socials-studio way — small local server, file-derived, never-break.
- **M8.** **A/B against a real render before trusting it.** Mix in the desk, then render, then compare.
  If the desk and the render disagree, the desk is worthless and everything after this is built on
  sand — so this is a gate, not a checkpoint.

**Pass 4 — effects**

- **M9.** Bake step: `(stem, chain)` → hashed cached file. High-pass, compression, master limiter.
- **M10.** Expose the chain in the desk. Bake on change, not on render.

**Pass 5 — fold into the reviewer**

- **M11.** Only after the desk has been used to actually finish the promo's mix.

---

## Measured audio behaviour — the desk must reproduce all three

Run 2026-08-16 with `src/templates/audio_sum_probe/` (self-registering, kept as a regression probe)
and `scripts/compare-rms.py`. A 440 Hz sine, so the expected numbers are arithmetic rather than
something to eyeball. **Re-run these if Remotion is ever upgraded** — all three are assumptions the
desk's WYSIWYG promise rests on.

### 1. ✅ Remotion sums overlapping `<Audio>` LINEARLY. No normalisation, no limiting.

Two distinct sources, identical content, `volume={0.25}` each: **+6.02 dB on both RMS and peak**,
against a theoretical +6.02. Exact.

This was the blocking unknown carried from `EDITOR_REVIEWER_SCOPE.md:172`. It is now settled, and it
settles the desk's core premise: a Web Audio `GainNode` graph and Remotion's bus do the same
arithmetic, so the desk can be trusted to predict the render.

### 2. 🔴 A MONO source is attenuated 3.01 dB when Remotion renders it to a stereo output.

Measured: a mono source at 0.125 FS, rendered at `volume={0.25}`, came out at 0.0221 FS — that is
−15.05 dB, of which −12.04 dB is the gain and the remaining **−3.01 dB is an equal-power pan law**
applied on the mono→stereo upmix. Reproduced at two different source levels.

**This matters more than it sounds, because every VO stem we have is mono** — `publish`, `saopaulo`
and `intro` all probe as 1 channel at 24 kHz, which is what OpenAI TTS returns. So a desk that loads
a mono stem into Web Audio and plays it without the same law will be **3 dB loud on every voice lane**,
consistently, and the mix will be quietly wrong in the one place it matters most. It is exactly the
class of silent WYSIWYG break the whole "one mix file" rule exists to prevent, arriving one level
lower down, in the audio engine rather than the data.

The desk must apply the same law per lane, keyed off the stem's actual channel count.

### 3. ⚠️ Two `<Audio>` tags with the SAME `src` at the same offset are DEDUPLICATED, not summed.

Found by accident: the first probe used one file twice and produced two **byte-identical** renders.
Consequences: a lane cannot be doubled by mounting it twice, and a desk that offers "duplicate lane"
must copy the file, not the reference.

### Still to check before the relevant step

1. **Does the browser's mp3 decode sample-align with ffmpeg's?** Decoders differ by an encoder-delay
   frame or two. Blocking for **M8**'s A/B — a few ms of offset will show up there and must not be
   mistaken for a bug in the mix. (Sidesteppable: bake stems to wav.)
2. **Peak or RMS for the lane meters.** Decide once. `edl-scored-music`'s mixing hierarchy is written
   in RMS, so the desk should probably agree with it rather than introduce a second vocabulary.

### Already confirmed — do not re-check

- `<Audio>` has no effects API; props are `volume` / `playbackRate` / `toneFrequency` / trim.
- The promo has 22 VO stems, no music, and every line at flat 1.0.
- `VO_LINES` carries **measured** `dur_s`, so lane extents are known without decoding.
- Remotion renders audio-only when the output path is `.wav` / `.mp3`.

---

## Decisions — ANSWERED by the operator 2026-08-16

1. **Where the desk lives: project-bright.** *"Not in socials studio. It has nothing to do with that,
   this is PB function."* Settled — this also closes the open decision
   `EDITOR_REVIEWER_SCOPE.md:181` left hanging. socials-studio's serving pattern may still be copied
   as a pattern; nothing crosses the repo boundary.
2. **v1 effect set: high-pass, compression, master limiter.** Confirmed as proposed. Creative
   effects deferred.
3. **Both direct and proposal modes.** The desk writes `mix.json` directly when a human is driving
   it, and can emit a proposed change for review when it is not. Note the implication for the build:
   a proposal is a **diff against the current mix**, so the writer needs to serialise a change, not
   just a state — worth designing in at M1 rather than bolted on later.
4. **Generated music, via ElevenLabs** — and the desk is the control layer that makes generated
   music usable. See headline 7; this is the reason the work is worth doing beyond one promo.

### Still open

- **Peak or RMS metering** (see measured behaviour, above). Low stakes, but decide before M7 so the
  desk and `edl-scored-music` speak the same language.

---

## Source footnote

Read this session: `remotion@4.0.454` audio props (`props.d.ts:24,25,33`), `package.json`,
`socials_promo/{SocialsPromo.tsx,vo.ts}`, the promo asset tree, `broadcast/bangbopTokens.ts`,
`studio/plans/{EDITOR_REVIEWER_SCOPE,AUDIO_BUILD_SCOPE,BACKLOT_REVIEWER_BORROW}.md`,
`socials-studio/server.py`. The `vo-budget.mjs` and `EDITOR_REVIEW_STAGE_PLAN.md` line references are
carried from `EDITOR_REVIEWER_SCOPE.md` and were **not** re-read here — verify before building on
them. Anything not cited to a `file:line` is Unconfirmed.
