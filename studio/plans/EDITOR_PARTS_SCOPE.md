# The editor over rendered parts: SCOPE (build after HEXTEROIDS is finished)

> Operator, 2026-10-22: *"the reviewer is working but we lost the canva style design for the ui. i wanted to have
> each slot shown on a timeline as we had it before. this code exists so i need you to scope its implementation into
> the reviewer/editor you have working here. find the code first and then scope the build. we can implement it later
> once the video is complete."*

## 1. What exists (found, not assumed)

| piece | where | what it does | state |
|---|---|---|---|
| **ProjectPage** | `apps/video-reviewer/src/pages/ProjectPage.tsx` (copied from video-bright) | the editor screen: **Timeline / Grid** toggle, a player, the slot panel | live at `/projects/:id` |
| **TimelineEditor** | `…/components/TimelineEditor.tsx` | **every slot as a block on one timeline**, width = duration, trim handles, selection | live, inside ProjectPage |
| **StoryboardStrip + SlotCard** | `…/components/StoryboardStrip.tsx`, `SlotCard.tsx` | the Canva-style grid of slot cards | live, inside ProjectPage |
| **SlotPanel + CommentThread** | `…/components/SlotPanel.tsx`, `CommentThread.tsx` | one slot's detail: approve / reject, notes and comments | live, inside ProjectPage |
| **editor-api.mjs** | `apps/claude-remotion/scripts/editor-api.mjs` | answers ProjectPage's `/api/...` calls from files, not video-bright's database | **only feeds slot-maker edits** (raw screen recordings → clips) |
| **ReviewPage** | `…/pages/ReviewPage.tsx` at `/review/:project` | what you saw today: a part list, one player, keyboard verdicts | live; **never used the grid or timeline** |

**Why the design was lost:**
- The build plan (`EDITOR_REVIEWER_BUILD.md` §3.4) specified the review screen as the Canva-style grid (StoryboardStrip + SlotCard).
- The first build (`6e9379c`) and its rebuild (`e15c905`, "around the review loop") went with a simple list instead.
- The video-bright editor screens were copied in later, but only wired to the slot maker.

So rendered films never reach the timeline. **The code exists; what's missing is the feed.**

## 2. The build: every film rendered in parts becomes an editor project

`render-parts.mjs` already writes each film's parts into `records/VIDEO_RECORD.json`, as files plus a verdict list. The editor needs those parts served as slots.

| # | change | where | size |
|---|---|---|---|
| 1 | **Films as projects.** `editor-api.mjs` gains a second source. Every `records/VIDEO_RECORD.json` with produced parts becomes a project, each part becomes a slot plus its asset (`review/<id>.mp4`), and length comes from its frames. Slot-maker edits keep working unchanged. | `editor-api.mjs` | ~120 lines |
| 2 | **Thumbnails** for the cards and timeline blocks: one still per part (its middle frame), written by `render-parts.mjs` beside the part and served as the asset's `thumbnail_path`. | `render-parts.mjs` | ~15 lines |
| 3 | **Verdicts as slot status.** Approve / reject / comment on a slot write the same `review[]` entries ReviewPage writes (pass / revise / note). Both screens then agree, and nothing is lost. | `editor-api.mjs` | ~30 lines |
| 4 | **Re-render this part.** A button on the slot panel runs `render-parts.mjs --only <id>` and shows progress as the editor's existing render job. "Generate Final" re-joins the parts and copies the film to the project's finals folder. Needs the parts spec and asset folders stored in the record, which `render-parts` writes. | `editor-api.mjs`, `render-parts.mjs`, `SlotPanel.tsx` | ~60 lines |
| 5 | **Read-only where the code decides.** A film's part lengths come from its script and code, so for film projects the timeline's trim handles and drag-reorder are hidden. They stay for slot-maker projects. | `TimelineEditor.tsx` / `ProjectPage.tsx` (a `readOnly` prop) | ~20 lines |
| 6 | **One way in.** The list page links each film straight to its editor (`/projects/:id`, Timeline view). Whether to keep ReviewPage as the quick keyboard pass or retire it is your call. | `ReviewListPage.tsx` | small |

**Not in this build:** editing a film by dragging (its parts are code), the mixing desk, other films' timeline exporters. Each film needs a small exporter like `scripts/hexteroids-timeline.ts`. HEXTEROIDS has one; Tower Bridge would need its own.

## 3. Order and "done"

1. **First, confirm the design.** Open `http://127.0.0.1:5199/projects` with a slot-maker project (e.g. the JEV clips), switch to Timeline, and check it's the UI you remember. If it isn't, the search goes on before any build.
2. Steps 1–3, tested on HEXTEROIDS draft 14. **Done when** `/projects/<hexteroids>` shows its 21 parts as timeline blocks with thumbnails, a part plays with sound, and approve / reject shows in both screens.
3. Step 4. **Done when** a "revise" on one part re-renders only that part, and the film is rebuilt and lands in finals.
4. Steps 5–6.

**Estimate:** about 250 lines, mostly `editor-api.mjs`. No new UI components; the video-bright screens are reused as they are.
