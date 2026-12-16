# Video reviewer in the editor - Scope & Build

> The minimal layer is a **read-only way to open a finished AI Top 5 render and see it as its parts** — a section list fed by `VIDEO_RECORD.json`, click-to-seek over the existing mp4, and (later) a per-section thumbnail. It is for the operator doing the morning sign-off, and for the builder who will otherwise be tempted to port a dormant enterprise React/Express app to get there. This document says what to build, what already exists, and — mostly — what to leave alone.

---

## Headline (read first)

**The corrected bottom line, after three adversarial passes overturned the synthesis on four points.**

The synthesis said: *the record is already a frame-accurate reviewer feed; add an id, an end, and a thumbnail; wire the record writer into the daily driver; build the reviewer; extract the audio spine and build the mixer.*

Four of those were wrong. The corrections, in order of how much they change the plan:

1. **INVERTED — the record is the right SHAPE but its VALUES are currently wrong.** The live `studio/projects/ai-top5/records/VIDEO_RECORD.json` records `total_frames: 3032` (`:20`) while its own `sections[]` sum to **3180** — cold open 195 + five stories × 555 + sign-off 210 (`:84-250`). That is **148 frames (~4.9s) of cumulative drift**, and the sign-off section starts *past the end of the file*. 555 is `STORY_MIN_FRAMES`, i.e. the writer fell back to token defaults instead of the audio-measured story lengths the render actually used. The "boundaries are approximate" branch (`apps/claude-remotion/scripts/record-ai-top5.mjs:139-150`) has **already fired**, and it left no trace in the JSON. A reviewer built on today's record seeks to the wrong story. **Record correctness is now step one, ahead of everything else.**

2. **INVERTED — "wire the record writer into the daily driver" is already done, and the file the synthesis targeted cannot do it.** The daily driver is `/top5render` (`.claude/commands/top5render.md`), a briefing for a background agent, and **its step 5 already runs `node scripts/record-ai-top5.mjs --video out/ai-top5_<DATE>_ed1.mp4`**. The synthesis's target, `apps/claude-remotion/scripts/make-ai-top5.mjs:244`, only *prints* the command and terminates **before the mp4 exists** (`:231-238` computes a not-yet-existing path; `:243` prints the render command). NOW #2 is deleted → NO-CHANGE. Consequence: the drift gate **must be a flag written into the JSON, never a non-zero exit**, because `/top5render` runs unattended and a hard fail stops the edition.

3. **INVERTED — wrong stills mechanism.** The synthesis picked `apps/claude-remotion/scripts/export-recipe-stills.mjs` ("80% written"). It is closer to 25%: it is built around a recipe props JSON (`:53-69`, `:97`, `:102`), derives frames from `duration_s * FPS`, and its missing-asset nulling pass (`:80-93`) targets `sections[].asset.path`, which AiTop5 does not have — so the crash mode the plan thought was covered ships **uncovered**. The right mechanism already runs daily: **`apps/claude-remotion/scripts/publish-handoff.mjs:265-390` seeks into the finished mp4 with ffmpeg and scores frames with PIL**. Seconds not minutes, no props contract, and — decisively — **it cannot desync from the mp4**, which dissolves the "render identity" blocker the completeness pass raised.

4. **REPRIORITISED — the record fix has a better justification than the reviewer, and it is a live defect.** `studio/reports/ai-top5-delivery-defects.md` (2026-08-03): **19 consecutive deliveries shipped a blank interstitial thumbnail**, hand-re-extracted downstream every morning. `publish-handoff.mjs:281` already accepts `--thumb-at`, documented as "when a pipeline knows better than this heuristic". Correct section starts *are* that knowledge. One line closes a bug that has bitten 19 times; the reviewer is speculative until someone has used it.

**Duplication found — this must not be buried.**

- **socials-studio already has a working local review UI.** `post_reviewer.html` is **1,366 lines** and running; `POST_QUEUE.md` auto-regenerates per-edition cards with media, rundown and "sign off before publishing"; `REVIEW_DUE.md` tracks what is outstanding. Different *subject* (post vs cut) but the same venue, same mp4, same morning, both ending in a verdict. It also answers the serving question: socials-studio already runs a local Flask bridge on `127.0.0.1:5055`. **The boundary between the two surfaces must be written down before any reviewer page is built**, and "section strip as a tab in the existing page" is a live option, not a fallback.
- **`judge-video` overlaps the reviewer's stated inputs.** Its declared inputs are literally the VIDEO_RECORD plus key stills, and its Lock 1 suite at `apps/claude-remotion/scripts/video-checks.cjs` already lists *"frame-math reconciles"*. **The drift gate belongs there as a check, not in a new script.** Also: deferring verdict capture starves `library/AGREEMENT.md`, which is the only named consumer the reviewer has today.

**Net.** Pass 1 is record correctness + `--thumb-at` + restoring the output copy + updating the skill — justified by the shipping defect, not by the reviewer. Pass 2 is a boundary decision with socials-studio, then (if it survives) one vanilla HTML page. Pass 3 is the mixing desk, **after the two live audio experiments close**. The whole of `apps/video-bright-mvp` — backend, api module, TimelineEditor, SlotPanel — is NO-CHANGE. Copy nothing.

---

## Locked constraints (scope to these; do not re-litigate)

1. **ai_top5 only.** Promo / `how_it_works` are explicitly out. Both maps independently flagged "make it work for all templates" as the scope trap that turns a small pass into a refactor of three templates (`PromoTV.tsx:49-64` has its own hand-placed 12-key envelope and inline VO offsets at `:118-124`).
2. **Review-only. No editing, no re-render from the surface.** Already decided: `studio/plans/EDITOR_REVIEW_STAGE_PLAN.md:62-63, 141-144` — "capture clean review passes before giving edit power, or what-the-human-changed conflates with what-the-system-produced."
3. **Nothing is copied out of `apps/video-bright-mvp`, and nothing imports back into it.** It is DORMANT (`CLAUDE.md:74`). This scoping session ran with cwd inside it; **commit nothing there**.
4. **The daily edition must never be stopped by this work.** `/top5render` runs unattended and its brief says "do not edit any source file… if something is broken, stop and report it". Every guard added here is a flag or a warning, never a non-zero exit.
5. **Do not touch audio this week.** `/top5render` carries two live experiments — a presenter voice on trial, and an edge-trim change whose **first run is today**. Moving the audio envelope now costs both readings.
6. **Single source of truth = the section rows themselves.** No separate template store, no registry. Already decided and already satisfied (`EDITOR_REVIEW_STAGE_PLAN.md:184-196`).
7. **The canonical record format is owned by the `record-final-video` skill** (`apps/claude-remotion/.claude/skills/record-final-video/SKILL.md`, per `studio/ASSET_RECORDS.md:47-52`). Any field added here updates that skill in the same pass. The CLAUDE.md media-records rule mandates **both** `VIDEO_RECORD.md` and `.json`.

---

## Per-item verdicts

### NOW

| Item | Evidence | Why load-bearing |
|---|---|---|
| **Fix the section timeline (drift gate + measured VO)** | `VIDEO_RECORD.json:20` `total_frames 3032` vs sections summing 3180 (`:84-250`); `record-ai-top5.mjs:128` calls `storyFramesFor(s.voFrames)` but live-API story objects built at `:42-46` **have no `voFrames` key**, and `patchAudioFromDataTs` (`:82-97`) patches only bed/intro/signoff/vo paths | Everything downstream — seek, thumbnails, `--thumb-at`, judge-video — reads these numbers. They are currently wrong by 4.9s. Fix: ffprobe each story's `vo` file for measured frames (reuse the `probeFrames` pattern at `generate-vo.mjs:289-295`) instead of trusting a field that may not exist. |
| **Persist the drift flag in the JSON** | `record-ai-top5.mjs:139-150` overrides `totalFrames` with the probed file length, leaves every `sections[].start` wrong, and prints "approximate" **to stderr only** | The failure is currently invisible in a background render log. Write `timeline_matches_file: false` + `drift_frames: N` + `sections_valid: false`. **Flag, not exit** (constraint 4). |
| **Section identity + extent** | `VIDEO_RECORD.json` sections carry `name`/`start`/`frames` only — no `id`, no `end`, no seconds; `sub[]` carries `frames` only, no cumulative `start`; `record-ai-top5.mjs:130` builds `name = \`#${s.n} ${s.headline}\`` | Headlines change daily, so `name` cannot key anything. Add a rank-based slug `id` (`cold-open`, `s5`…`s1`, `sign-off`), `end`, derived seconds, cumulative `sub[].start`. |
| **Drop zero-length sub-phases** | Every story's `sub[]` ends with a takeaway of `frames: 0` — `VIDEO_RECORD.json:115-118`, `:146-149`, `:177-180`, `:208-211`, `:239-242` | A sub-phase strip renders zero-width/duplicate elements; "jump to takeaway" seeks to the same frame as the explainer end. Filter `frames === 0` or emit `visible: false`. |
| **Emit a relative video path** | `VIDEO_RECORD.json:6` is an absolute escaped Windows path (`<absolute path>\\out\\ai-top5_ed1.mp4`); `record-ai-top5.mjs:25` `resolve(--video)`, `:157` `video.file` | No browser can build a URL from it, and there is no `source_file` key (unlike promo v1). Add `video.file_rel` alongside the absolute path in the same change. |
| **Feed `--thumb-at` from section starts** | `publish-handoff.mjs:281` already accepts `--thumb-at`, documented as "when a pipeline knows better than this heuristic"; defect record at `studio/reports/ai-top5-delivery-defects.md` (19 blank interstitial thumbnails) | This is the *reason* to fix the record. One line, closes a bug with 19 occurrences, and pays for pass 1 on its own. |
| **Restore the dated output copy** | `studio/output/ai-top5/` stops at `2026-07-25`; `/top5render` has no copy step; the rule is `studio/ASSET_RECORDS.md` | Supplies a dated, editioned, **already-mandated** serving root — which makes the invented `render_id` namespacing scheme unnecessary. |
| **Update the `record-final-video` skill** | `studio/ASSET_RECORDS.md:47-52` names the skill as owner of the canonical format | Otherwise the added fields are an undocumented fork and the next record diverges again (`ASSET_RECORDS.md:74-81` already flags that discipline lapsed because the skill is undiscoverable). |
| **Drift gate as a judge-video check** | `apps/claude-remotion/scripts/video-checks.cjs` Lock 1 already lists "frame-math reconciles" | The check has a home. Do not write a new script for it. |

### DEFER

| Item | Why |
|---|---|
| **The reviewer page itself** | Blocked on the socials-studio boundary decision. If the answer is "a tab in `post_reviewer.html`", the page is not a new build at all. |
| **Per-section thumbnails** | The mp4 is its own thumbnail once you can seek it. Adds unmeasured time to every daily render. When it happens, use the `publish-handoff.mjs:265-390` ffmpeg-seek mechanism, **not** `export-recipe-stills.mjs`. |
| **Verdict/comment capture (CommentThread, write-back)** | Drags in the only real architecture decision — how a browser page writes to disk. Note the cost honestly: deferring this starves `library/AGREEMENT.md`. |
| **`export-recipe-stills.mjs` as the stills path** | Props contract does not transfer (`:53-69`, `:97`, `:102`); nulling pass (`:80-93`) targets a field AiTop5 lacks. |
| **`schema: 'video_record_v2'` key** | Nothing branches on it yet. Add when a consumer does. |
| **Record-format reconciliation (promo v1 ↔ generated)** | They share zero keys for the same facts; ai_top5-only scope sidesteps the whole project. |
| **TimelineEditor.tsx in any form** | Cards are flex-flow with computed `width` + `flexShrink: 0` (`TimelineEditor.tsx:391-393, 426-432`) and the playhead is hardcoded to `left: 0` (`:387`). A playhead needs an absolute-position rewrite. Its drag-then-commit pattern (`:52-57`, `:125-156`, `:176-241`) is the real prize — for the editing phase, later. |
| **`api/client.ts` and the api module** | Clean, but a static page reading a local JSON file needs no transport. |
| **Mixing desk (both parts)** | Constraint 5. Also: `audioSpine.ts` extraction has **zero consumers** until the mix script lands, and its acceptance criterion (byte-identical render diff) needs a frozen `data.json` fixture nobody has scoped. |
| **Generalising the mixer; per-lane VO gain; unifying duplicated bed constants** | `generate-vo.mjs:299-312` concatenates into one mp3 and `:470` deletes the parts; VO is fixed at 1.0 by house rule (`tokens.ts:239-241`). |
| **Tailwind port for copied components** | Moot if nothing is copied. `apps/claude-remotion` has no tailwind, no vite, no router. |

### NO-CHANGE

| Item | Why |
|---|---|
| **`apps/video-bright-mvp/backend` — Express, `node:sqlite`, 14 routers, sessions, `/uploads`** | Only 4 of 14 routers touch review (`backend/src/index.ts:78-91`); the review tables are already a flat document shape (`db.ts:197-254`); `db.ts:275` `review_events.user_id NOT NULL REFERENCES users(id)` is an auth dependency you would strip anyway. Copying it imports a DB, a migration block and 10 dead routers to gain nothing. |
| **`SlotPanel.tsx`** | Most coupled file in the set — `:4` imports three api modules, `:12` `useAuth`, `:13` `canEdit/canReview`, `:2` `useNavigate`. ~6 of 10 sections are authoring-only. |
| **Wiring `record-ai-top5.mjs` into `make-ai-top5.mjs`** | Already runs, from `/top5render` step 5. The target file terminates before the mp4 exists. |
| **The hand-written promo `VIDEO_RECORD`** | A hand-copied snapshot of a computed value with no regeneration path — `how_it_works/tokens.ts:49-54` re-derives `SCENES` from measured VO, so any re-voice invalidates it. Do not point the reviewer at it; do not fix it here. |
| **`assets.clips[].at_s` as a timeline position** | It is a source **in-point**, not a timeline time (`VIDEO_RECORD.json:235-283`; `VIDEO_RECORD.md:115-121` confirms the column is "In"). Anything reading it as placement is silently wrong. |
| **EDITOR_REVIEW_STAGE_PLAN storage decision (Option A / slots table)** | Rationale survives verbatim and is already satisfied by `sections[]`. Mechanism (SQLite rows, `seedSlots`, slot-create endpoint, role auth) is dead. |
| **Review-only + freeze-editing-first** | Already decided (`:62-63`, `:141-144`). Adopt as-is. No work. |
| **Guided Stage 0 / Susan Gate 1 / `flexible_cut_v2` importer / bridge wiring** | No container, no Susan, no render-worker service (`CLAUDE.md:5-8`; `STUDIO.md:153`). Nothing to port. |
| **`preview-guided-stills.mjs`** | Service-era. Dead. |

---

## NOW vs DEFER table

| # | NOW (pass 1 unless noted) | DEFER to |
|---|---|---|
| 1 | Measured-VO story frames in `record-ai-top5.mjs` | — |
| 2 | Drift flag persisted in the JSON (never an exit code) | — |
| 3 | Section `id` / `end` / seconds / cumulative `sub[].start` / drop zero-frame subs | — |
| 4 | `video.file_rel` | — |
| 5 | `--thumb-at` fed from section starts | — |
| 6 | Restore `studio/output/ai-top5/` dated copy in `/top5render` | — |
| 7 | Update `record-final-video` skill + `VIDEO_RECORD.md` | — |
| 8 | Drift gate as a check in `video-checks.cjs` | — |
| 9 | Boundary decision vs `post_reviewer.html` (pass 2, decision not build) | — |
| 10 | Reviewer page | pass 2, after #9 |
| 11 | Per-section thumbnails (via `publish-handoff.mjs` ffmpeg seek) | pass 2, after the page proves useful |
| 12 | Verdict capture → `AGREEMENT.md` | pass 2+ |
| 13 | `audioSpine.ts` extraction + `mix-preview.mjs` | pass 3, after the audio trials close |
| 14 | Everything from `apps/video-bright-mvp` | never (NO-CHANGE) |

---

## Dependency-ordered build sequence

**Pass 1 — record correctness (justified by the delivery defect, not the reviewer)**

- **A0.** Read `apps/claude-remotion/src/templates/ai_top5/layout.ts` before writing a line. `STORY_STARTS`, `STORY_FRAMES`, `STORY_COUNT`, `SIGN_OFF_START`, `TOP_STORY_START` are load-bearing, and `describeLayout()` is documented as existing for the record tooling.
- **A1.** Reproduce the drift: sum `sections[].frames` against `total_frames` on the last two real editions. Confirm the fallback path (555 = `STORY_MIN_FRAMES`) is what fires.
- **A2.** Make `record-ai-top5.mjs` ffprobe each story's `vo` file for measured frames rather than reading `s.voFrames`. Re-run against a real edition; sum must reconcile to the probed file length.
- **A3.** Persist `timeline_matches_file` / `drift_frames` / `sections_valid` when it does not reconcile. Warn loudly; **exit 0**.
- **A4.** Section `id` (rank-based slug), `label`, `end`, derived seconds, cumulative `sub[].start`, drop `frames: 0` subs, `video.file_rel`.
- **A5.** Feed `--thumb-at` in `publish-handoff.mjs` from the (now correct) section start. Verify against one delivery — this is the 19-defect fix.
- **A6.** Restore the dated `studio/output/ai-top5/<date>_ed<n>/` copy step in `/top5render`.
- **A7.** Update `record-final-video/SKILL.md` + `rules/layer-record-schema.md` and the `.md` half of the record. Add the frame-math check to `video-checks.cjs`.

**Pass 2 — the surface (only after pass 1 has run clean for a few editions)**

- **B1.** Decide the socials-studio boundary (see Open decisions). Write it down.
- **B2.** If a separate page survives B1: one self-contained vanilla HTML file — fetch the record, render N buttons, set `video.currentTime`. No React, no build, no Tailwind port, no `data-demo`/`__mock__`/`/uploads` strip pass. Preflight: record exists, `generated_at` newer than the mp4 mtime, `sections_valid` true — otherwise one honest banner and a plain player, **never** a section grid.
- **B3.** Use it in anger for a week before adding anything.
- **B4.** Only then: thumbnails (ffmpeg seek per `publish-handoff.mjs:265-390`) and verdict capture into `AGREEMENT.md`.

**Pass 3 — mixing desk (after the presenter-voice and edge-trim trials close)**

- **C1.** Freeze a `data.json` fixture so "byte-identical" is testable.
- **C2.** Move `AiTop5Composition.tsx:55-107` verbatim into `audioSpine.ts` exporting `buildAudioSpine()` — pure module-scope consts and a deterministic loop, no hooks/JSX.
- **C3.** `mix-preview.mjs`: atrim each stem to its Sequence window, `-stream_loop` the bed, envelope as `volume=eval=frame`, `amix=normalize=0`. Emit mp3 + a JSON sidecar of levels. A/B against one real render's audio before trusting it.

---

## The virtual mixing desk — where it fits, and whether it should be in v1 at all

**It should not be in v1.** It arrived on the same commissioning list as the reviewer, but it is a different concern: different input, different output, different user need, different failure modes. The synthesis itself admitted the mixer's output *has nowhere to surface* — the reviewer UI was never scoped to host it.

What is genuinely settled and worth banking:

- **The blocker is gone.** The bundled compositor ffmpeg (`node_modules/@remotion/compositor-win32-x64-msvc/ffmpeg.exe -filters`) carries `amix`, `adelay`, `apad` and `volume`. No `FFMPEG_BIN` override needed — though `scripts/ffmpeg-bin.mjs:24` already honours one as an escape hatch.
- **The envelope is already a deterministic data structure** — `AiTop5Composition.tsx:66-102`, piecewise-linear in linear gain, which maps exactly onto `volume=eval=frame`. A compressor would be actively wrong: it would produce a mix that differs from the render, defeating the point.
- **The design constraint is non-negotiable: share the module or hard-assert; never re-derive.** `scripts/vo-budget.mjs:1-37` documents four days of amputated VO on air caused by exactly that duplication, and `:98-121` `assertMatchesTokens()` is the house pattern for the guard.

Why it waits: constraint 5 (two live audio experiments, one first-running today), two unresolved runtime unknowns (below), and zero consumers until part B lands.

---

## Runtime checks the operator must run FIRST

Already confirmed — do not re-check:

- Bundled ffmpeg carries `amix`, `adelay`, `apad`, `volume`.
- `record-ai-top5.mjs` **is** invoked daily, by `/top5render` step 5.
- The live record has no `schema` key; sections carry no `id`/`end`/seconds; `sub[]` has no `start`.
- `apps/claude-remotion/package.json` has no tailwind, no vite, no router.
- The "approximate boundaries" path **has already fired** on the live record (3180 vs 3032).

To run before building:

1. **Sum `sections[].frames` vs `total_frames` on the last two editions.** Confirms whether the drift is every-run or occasional. This decides whether A2 is urgent or merely correct.
2. **Read `src/templates/ai_top5/layout.ts`.** Blocking for A2/A4 and for the mixer.
3. **Keyframe interval of a rendered mp4** — `ffprobe -skip_frame nokey`. Decides whether per-section seeking lands accurately or drifts to the nearest I-frame. Blocking for B2.
4. **Confirm `studio/output/ai-top5/` really stopped at 2026-07-25** and that no other copy step exists elsewhere. Blocking for A6.
5. **Open `post_reviewer.html` and the current `POST_QUEUE.md`** before B1. You cannot decide the boundary without seeing what the existing surface already shows.
6. Pass-3 only: does `volume=eval=frame` accept a long nested `if(lt(t,T),…)` expression in this build? Does Remotion sum overlapping `<Audio>` linearly, or normalise/limit? (`numberHit` 0.9 + `riser` 0.85 + VO 1.0 all overlap at #1.)
7. Pass-3 only: do `public/audio/sfx/{coldOpenSlam,whoosh,numberHit,riser}.mp3` all exist? They are referenced unconditionally.

**Hygiene:** the working tree already has uncommitted edits to `apps/claude-remotion/src/templates/ai_top5/data.ts` and both `studio/projects/ai-top5/records/VIDEO_RECORD.*` — the exact files pass 1 rewrites. Resolve those before starting. Commit nothing under `apps/video-bright-mvp`.

---

## Open decisions for the owner

1. **socials-studio boundary — the big one.** `post_reviewer.html` (1,366 lines) already reviews the same mp4, the same morning, ending in a verdict. Is the section strip **a tab in that page**, or a separate surface? If it is a tab, most of pass 2 disappears and the Flask bridge on `127.0.0.1:5055` solves serving for free. **Answer before B2, not after.**
2. **Section id scheme.** Rank-based slugs (`cold-open`, `s5`…`s1`, `sign-off`) thread history across editions; headline slugs are self-describing but change daily. Recommendation: rank-based. Low stakes — the record is fully regenerated each render, so ids are re-derivable.
3. **Does the reviewer ever write to disk?** If yes, that forces a local server (or the socials-studio bridge) and changes the shape of everything. It also determines whether `AGREEMENT.md` gets fed. Answer before B2.
4. **Is a browser surface a documented exception to "no web UI" (`STUDIO.md:5-7`), or does socials-studio already hold that exception?** Related to #1.
5. **Does `judge-video` own the drift gate, or does the record writer?** Recommendation: writer flags, `video-checks.cjs` enforces.
6. **Scope confirmation: ai_top5 only for v1**, promo and `how_it_works` explicitly out.

---

## Source footnote — method, and what each pass changed

Five scoped mapping agents (video-bright frontend; video-bright backend; the VIDEO_RECORD format; the prior `EDITOR_REVIEW_STAGE_PLAN`; the mixing desk) fed one synthesis, then three adversarial passes and a cross-cutting reconcile.

- **Synthesis** produced 6 NOW items: record v2 fields, wire the record writer into `make-ai-top5.mjs`, adapt `export-recipe-stills.mjs`, a React reviewer page, `audioSpine.ts`, `mix-preview.mjs`.
- **Minimalism pass** cut NOW from 6 to 3 and found the first inversion: the record-writer wiring **cannot work at the named location** because `make-ai-top5.mjs` ends before the mp4 exists. Also killed the React copy in favour of ~80 lines of vanilla HTML, and unbundled the mixer as a separate concern.
- **Completeness pass** found the `voFrames` hole (never populated on the live-API path), that the "approximate" branch repairs the total but leaves section starts wrong, that no render identity joins record↔stills↔mp4, and that nothing serves the mp4.
- **Contract pass** produced the headline inversion by actually reading the live record: **3180 vs 3032 frames**. It also demoted `export-recipe-stills.mjs` from "80% written" to ~25%, and found the zero-length takeaway sub-phases and the absolute Windows path.
- **Reconcile** overturned three things the scoped agents could not see: `/top5render` **already runs the record writer** (so NOW #2 → NO-CHANGE, and a hard-fail drift gate would stop the unattended edition); `publish-handoff.mjs:265-390` is the correct stills mechanism and **dissolves the render-identity blocker**; and the 19-delivery blank-thumbnail defect gives the record fix a far stronger justification than the reviewer. It also surfaced the socials-studio and judge-video duplication, the `record-final-video` skill's ownership of the schema, the lapsed `studio/output/` copy (which replaces the invented `render_id` scheme), and the two live audio experiments that push the mixer to pass 3.

Anything not evidenced by a `file:line` above is **Unconfirmed** and should be verified before it is built on — in particular the exact line numbers inside `post_reviewer.html`, `video-checks.cjs`, `top5render.md` and `ai-top5-delivery-defects.md`, which were read for content but not line-cited.
