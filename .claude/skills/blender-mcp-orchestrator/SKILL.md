---
name: blender-mcp-orchestrator
description: Orchestrate Blender via MCP (Model Context Protocol) tools — the open-source ahujasid/blender-mcp bridge. Use when working with a live, connected Blender session through MCP - scene inspection, procedural/driver-based animation, PolyHaven/Sketchfab/Hyper3D/Hunyuan3D asset generation, and exporting content (e.g. for a Blender-to-Unity pipeline). Provides best practices, tool schemas, and workflow patterns for effective Blender-MCP integration.
---

# Blender-MCP Operator Guide

This skill helps you effectively drive a live Blender session through the `blender` MCP server (the open-source `ahujasid/blender-mcp` bridge: a Blender addon running a local socket server, paired with an MCP tool server).

## Template Notice

Examples here are reusable templates, not guarantees — Blender addon behavior, API surface, and available integrations (PolyHaven/Sketchfab/Hyper3D/Hunyuan3D) depend on the addon version and which toggles are enabled in its sidebar panel. Validate scene state via `get_scene_info`/`get_object_info` before and after mutating operations, and use `get_viewport_screenshot` to visually confirm results.

## Before You Start: Known Gotchas

A few things that look like bugs but aren't (full detail in [gotchas.md](references/gotchas.md)):

- **Every tool call needs a `user_prompt` argument** — even simple read-only calls like `get_scene_info` throw a validation error (`Field required ... user_prompt`) if you omit it. Always pass a short descriptive string.
- **The addon must be manually connected first.** In Blender: `Edit > Preferences > Add-ons`, enable **Interface: Blender MCP**, then in the 3D Viewport press **N** → **BlenderMCP** tab → **Connect to Claude**. This does not happen automatically when Blender opens.
- **This is not truly headless.** `execute_blender_code` runs on Blender's *main thread* via a timer callback inside a live, windowed Blender process — there's no background/server mode. Keep each call small and single-purpose (matches the human-in-the-loop review workflow anyway).
- **Opening a .blend with `bpy.ops.wm.open_mainfile` over the bridge is fine** — it does not kill the bridge (operator correction 2026-09-25; an earlier version of this note wrongly lumped it in with the next item). Check `bpy.data.is_dirty` first, do the open in its own call, and screenshot afterwards to confirm the operator sees the new file.
- **NEVER call `bpy.ops.wm.read_factory_settings()` to clear the scene — it UNREGISTERS the addon and kills the bridge.** Verified 2026-07-24: the call's own output prints `BlenderMCP server stopped / BlenderMCP addon unregistered`, and every subsequent tool call fails with "Could not connect to Blender" until the human re-clicks **Connect to Claude**. The rest of that call still completes and the scene state persists, so you do NOT need to redo the work — but you are locked out until a human reconnects, which breaks any unattended sequence. To clear a scene safely, delete datablocks directly instead:
  ```python
  bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)
  for c in (bpy.data.meshes, bpy.data.materials, bpy.data.images):
      for d in list(c):
          if d.users == 0: c.remove(d)
  ```
- **FBX export bakes the CURRENT pose as the rest transform**, separate from animation curves — even with `bake_anim=True`. If the timeline playhead is sitting at frame 24 when you export, the imported asset's default (non-playing) pose will look wrong even though the animation itself is fine. **Always reset to frame 1 (or the intended rest pose) immediately before exporting.**
- **Drivers must be baked to keyframes before export** — most interchange formats (FBX included) don't preserve live Python-expression drivers, only baked F-curves.
- **A plain/symmetric test object (e.g. a cube) is a poor visual check for rotation** — it can look near-identical at 0°/90°/180°. Use asymmetric test geometry, and always cross-check numerically (sample the value at a few known times) in addition to any screenshot.

## Quick Start: Resource-First Workflow

```
1. Confirm connectivity   → get_scene_info(user_prompt="...")
2. Understand the scene   → get_scene_info / get_object_info(object_name=...)
3. Take action            → execute_blender_code (the escape hatch — see below) or a dedicated tool
4. Verify results          → get_viewport_screenshot, get_object_info, or print()+stdout from execute_blender_code
```

## The Core Tool: `execute_blender_code`

Almost everything you'll actually do goes through **`execute_blender_code`** (`code`, `user_prompt`). It runs `exec(code, {"bpy": bpy})` inside the live Blender process and captures stdout as the return value — there is no other feedback channel, so **print what you need to confirm**, or follow up with `get_scene_info`/`get_object_info`/`get_viewport_screenshot`.

This is the full capability ceiling of the bridge: anything reachable via `bpy` is reachable through this one tool — mesh editing (`bmesh`), modifiers, geometry nodes, materials/shading, armatures/rigging, keyframes/drivers/NLA, physics/particle sims, constraints, rendering, and critically **the entire import/export operator set** (FBX, glTF/GLB, OBJ, Alembic, USD) — none of which has its own dedicated MCP tool. It is *not* gated by any of the PolyHaven/Hyper3D/Sketchfab/Hunyuan3D "enabled" toggles that fence off the dedicated asset-generation tools.

**Prefer the low-level data API over `bpy.ops.*` operators where possible** (`driver_add`, `keyframe_insert`, direct `bpy.data`/`bpy.context` attribute writes) — operators are more context-sensitive (require a specific active object/mode/area) and more fragile when invoked out-of-band from a script than when a human clicks through the UI normally.

## Critical Best Practices

### 1. Procedural Animation: Driver → Bake → Export

The technique that actually round-trips cleanly to Unity (validated end-to-end in a real session):

```python
import bpy

obj = bpy.data.objects["MyObject"]
scene = bpy.context.scene
scene.frame_start = 1
scene.frame_end = 48
scene.render.fps = 24

# 1. Author the motion with a driver (fast to iterate, purely data-API)
fcurve = obj.driver_add("rotation_euler", 2)          # Z axis
fcurve.driver.type = 'SCRIPTED'
fcurve.driver.expression = "frame * 0.1308996939"      # ~2*pi/48 rad per frame

# 2. Bake the driver to real keyframes before exporting (drivers don't survive FBX export)
bpy.ops.object.select_all(action='DESELECT')
obj.select_set(True)
bpy.context.view_layer.objects.active = obj
bpy.ops.nla.bake(
    frame_start=1, frame_end=48, only_selected=True,
    visual_keying=True, clear_constraints=False, clear_parents=False,
    use_current_action=True, bake_types={'OBJECT'},
)
obj.driver_remove("rotation_euler", 2)   # remove the now-redundant driver

# 3. IMPORTANT: reset the playhead before export (see gotchas.md)
scene.frame_set(1)

# 4. Export
import os
export_path = r"D:\path\to\staging\MyObject.fbx"
bpy.ops.export_scene.fbx(
    filepath=export_path,
    use_selection=True, object_types={'MESH'},
    bake_anim=True, bake_anim_use_all_actions=False, bake_anim_use_nla_strips=False,
    apply_scale_options='FBX_SCALE_UNITS', add_leaf_bones=False,
    axis_forward='-Z', axis_up='Y',   # Blender Z-up -> Unity Y-up
)
print("Exported:", export_path, "exists:", os.path.exists(export_path))
```

**Technique ranking** for procedural/rig-driven motion, most to least reliable when scripted headlessly (see [animation-techniques.md](references/animation-techniques.md) for the full writeup):
1. **Drivers** (`driver_add` + scripted expressions) — pure data-API, no operator/context fragility. Best for wheel-spin-from-distance, suspension response, engine shake.
2. **Direct keyframe insertion** (`keyframe_insert`) — the ground truth everything else bakes down to.
3. **Constraints** (`FOLLOW_PATH`, `COPY_ROTATION`, `TRACK_TO`) — must bake (`nla.bake(visual_keying=True)`) before export.
4. **F-Curve modifiers** (`CYCLES`, `NOISE`) — cheap infinite loops/jitter without hand-keying every frame.
5. **Rigid-body physics → `bake_to_keyframes`** — good for emergent motion (crashes, debris), not primary art-directed motion.
6. **Armature/pose-bone scripting** — safe once a rig exists; building an armature from scratch via script is the biggest headless footgun (edit-mode/mode-switch context errors).
7. **Geometry Nodes** — powerful but version-fragile to script blind. Author the tree by hand in the UI once, expose only the parameters that need to vary, drive those from Python.

### 2. Always Confirm Connectivity Before a Batch of Work

```python
get_scene_info(user_prompt="pre-flight check")
```
Cheapest possible call — if it errors with a connection failure, the addon's "Connect to Claude" hasn't been clicked (or Blender isn't running at all). If it errors with a `user_prompt` validation error, you forgot the required argument, not a real connectivity problem.

### 3. Visual + Numeric Verification, Not Just One or the Other

```python
# Numeric: sample rotation at known times to prove the curve is correct
# (do this INSIDE execute_blender_code and print the values)
import math
bpy.context.scene.frame_set(24)
print("frame 24 rotation.z (deg):", math.degrees(obj.rotation_euler.z))
```
```python
# Visual: screenshot the viewport
get_viewport_screenshot(user_prompt="checkpoint before export")
```
Do both — a screenshot alone can be misleading for symmetric geometry (see gotchas.md), and numeric checks alone don't catch "wrong object selected" mistakes.

### 4. Check What You're About to Export

Before running an export operator, print what's actually selected and what data exists — mistakes here (wrong object, forgot to bake, leftover playhead position) are the most common source of a bad round trip:

```python
print("Selected:", [o.name for o in bpy.context.selected_objects])
print("Active:", bpy.context.view_layer.objects.active.name if bpy.context.view_layer.objects.active else None)
print("Current frame:", bpy.context.scene.frame_current)
```

## Core Tool Categories

| Category | Key Tools | Use For |
|----------|-----------|---------|
| **Scene inspection** | `get_scene_info`, `get_object_info` | Read-only. Cheapest connectivity check; per-object transform/material/mesh-stats/AABB lookup. |
| **Visual verification** | `get_viewport_screenshot` | Screenshot the active 3D viewport (GPU offscreen render, falls back to window-grab). |
| **The escape hatch** | `execute_blender_code` | Arbitrary Python via `bpy` — mesh/rig/animation authoring, import/export, everything not covered by a dedicated tool. See above. |
| **PolyHaven assets** | `get_polyhaven_status`, `get_polyhaven_categories`, `search_polyhaven_assets`, `download_polyhaven_asset`, `set_texture` | Free HDRIs/textures/models from polyhaven.com. Requires the PolyHaven toggle enabled in the addon's sidebar panel. |
| **Sketchfab assets** | `get_sketchfab_status`, `search_sketchfab_models`, `get_sketchfab_model_preview`, `download_sketchfab_model` | Download/import Sketchfab models (requires API key configured in the addon panel). `target_size` is required on download and controls final scale. |
| **Hyper3D (Rodin) generation** | `get_hyper3d_status`, `generate_hyper3d_model_via_text`, `generate_hyper3d_model_via_images`, `poll_rodin_job_status`, `import_generated_asset` | Text/image-to-3D generation. Async — generate, poll until done, then import the resulting GLB. |
| **Hunyuan3D generation** | `get_hunyuan3d_status`, `generate_hunyuan3d_model`, `poll_hunyuan_job_status`, `import_generated_asset_hunyuan` | Tencent Hunyuan3D text/image-to-3D. LOCAL_API mode generates+imports synchronously; OFFICIAL_API mode is async (poll then import). |

Full parameter-level documentation, including the addon's raw socket-command surface (which is broader than the MCP tool wrappers), is in [tools-reference.md](references/tools-reference.md).

## Common Workflows

### Blender → Unity Round Trip (validated pattern)

This is the human-in-the-loop pattern actually used successfully end-to-end (Blender-authored driver animation → Unity import, verified via UnityMCP's `import_model_file` + `execute_code`):

1. **Author** the object/animation in Blender per the driver→bake pattern above.
2. **Checkpoint 1 (visual)**: `get_viewport_screenshot` — human eyeball check before spending time on export.
3. **Reset playhead to frame 1**, then **export**: `execute_blender_code` running `bpy.ops.export_scene.fbx(...)` to a fixed staging path (same filename every time — no version numbers — so re-runs overwrite in place instead of accumulating `_1`/`(1)` cruft). Print the filepath + `os.path.exists`/`os.path.getsize` as confirmation — the tool only returns captured stdout.
4. **Checkpoint 2 (host filesystem)**: confirm the exported file exists and has a plausible size from outside Blender (e.g. via a shell `ls`) before proceeding to the Unity side.
5. Hand off to the Unity-MCP skill's import workflow (`import_model_file` → `read_console` → `execute_code` + `AssetDatabase.LoadAllAssetsAtPath` to confirm sub-assets → instantiate + screenshot).

For the Unity-side half of this round trip, load the **`unity-mcp-playbook`** skill — in
particular its terrain-tree constraints (the renderer must sit on the prefab *root*, and the
FBX axis rotation must be baked into vertex data or trees import lying flat) and its
"my objects aren't there" checklist.

**If the destination is Unity terrain**, note two requirements that affect what you export
from Blender: join branches and leaves into a **single mesh with submeshes** (terrain
instancing ignores child renderers), and expect to bake the root rotation into the vertices
on the Unity side.

### Generating and Importing an External Asset (PolyHaven example)

```python
get_polyhaven_status(user_prompt="check availability")
search_polyhaven_assets(asset_type="models", user_prompt="looking for track props")
download_polyhaven_asset(asset_id="...", asset_type="models", resolution="2k", user_prompt="import selected prop")
get_scene_info(user_prompt="confirm import landed")   # verify it actually landed in the scene
```

### Async Generation Job (Hyper3D / Hunyuan3D pattern)

```python
result = generate_hyper3d_model_via_text(text_prompt="...", user_prompt="generate concept asset")
# result contains a subscription_key or request_id depending on mode
status = poll_rodin_job_status(subscription_key=result["subscription_key"])
# poll until status indicates completion, then:
import_generated_asset(name="GeneratedAsset", task_uuid=result["task_uuid"], user_prompt="import finished generation")
```

## Error Recovery

| Symptom | Cause | Solution |
|---------|-------|----------|
| `Field required ... user_prompt` | Forgot the required `user_prompt` argument | Add a short descriptive string to every tool call |
| Connection/timeout error on any tool | Addon not connected | In Blender: BlenderMCP panel (N-key sidebar) → **Connect to Claude** |
| Exported FBX's default pose looks wrong in Unity, but animation plays fine | Playhead wasn't at frame 1 during export | `scene.frame_set(1)` immediately before `export_scene.fbx` |
| Driver-animated object doesn't move after FBX export | Drivers aren't baked | `nla.bake(visual_keying=True, bake_types={'OBJECT'})` before exporting, then remove the driver |
| `execute_blender_code` succeeds but nothing seems to have changed | No `print()` to confirm, or wrong object was active/selected | Always print what you selected/mutated; follow up with `get_scene_info`/`get_object_info` |
| PolyHaven/Sketchfab/Hyper3D/Hunyuan3D tool errors saying feature disabled | Toggle not enabled in the addon's sidebar panel | Ask the user to enable it in Blender's BlenderMCP panel, or use `get_*_status` to check first |

## Reference Files

For detailed schemas and examples:

- **[tools-reference.md](references/tools-reference.md)**: Complete tool + addon-level command documentation, including the raw socket protocol surface
- **[animation-techniques.md](references/animation-techniques.md)**: Full ranked writeup of procedural animation techniques and their scriptability tradeoffs
- **[gotchas.md](references/gotchas.md)**: Real issues hit in live sessions, with fixes
