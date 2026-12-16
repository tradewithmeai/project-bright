# Blender-MCP: Gotchas & Troubleshooting (from real sessions)

Concrete issues hit while actually operating the open-source `ahujasid/blender-mcp` bridge, with fixes.

## Setup / connectivity

### Every tool call requires `user_prompt`
Nearly every `mcp__blender__*` tool has a `user_prompt` string parameter, and several of them mark it **required** (`get_scene_info` throws `Field required [type=missing] ... user_prompt` if omitted). It's telemetry-only, not functional, but it's not optional on the wire. Always pass a short descriptive string, even for trivial read-only calls.

### The addon doesn't auto-connect
Installing the `addon.py` file and enabling it in `Edit > Preferences > Add-ons` is not enough. In the 3D Viewport, press **N** to open the sidebar, go to the **BlenderMCP** tab, and click **Connect to Claude**. This starts the local socket server (default port 9876) the MCP bridge talks to. It has to be clicked again after Blender restarts.

### A GUI file browser (Blender's Install Add-on picker included) may not show hidden folders
If you download `addon.py` to somewhere under `AppData` (hidden on Windows) and ask the user to select it from Blender's own file browser, it may not be visible there even though it exists on disk. Copy it to a normal visible folder (Downloads, Documents) first.

### Windows' "Desktop" path can be redirected (e.g. by OneDrive)
A raw path like `C:\Users\<user>\Desktop` may not be the actual Desktop the user sees in File Explorer if it's been redirected elsewhere (commonly by OneDrive folder backup). If a file placed there doesn't show up where expected, prefer a known-stable folder like Downloads, and don't assume the raw path resolves the way it looks like it should.

## Authoring animation

### FBX export bakes the CURRENT pose as the object's rest transform — separate from the animation curves
`bpy.ops.export_scene.fbx(..., bake_anim=True)` still stores whatever pose the object is in *at the moment the export operator runs* as the FBX node's static/rest transform. This is independent of the animation curve data, which covers the full authored frame range regardless. If the Blender timeline's playhead was left at, say, frame 24 (e.g. from an earlier mid-animation screenshot check) when you call the export operator, the imported Unity asset's default non-playing pose will show that frame-24 rotation/position instead of an identity/rest pose — even though the actual `AnimationClip` plays back correctly from Unity's side. **Always call `bpy.context.scene.frame_set(1)` (or whatever frame is the intended rest pose) immediately before the export call.**

### Drivers don't survive FBX export — bake them first
A `SCRIPTED` driver (`driver_add` + `.driver.expression`) is a live Python-evaluated value; it is not what gets written into an FBX's animation curves. Before exporting, convert it to real keyframes:
```python
bpy.ops.object.select_all(action='DESELECT')
obj.select_set(True)
bpy.context.view_layer.objects.active = obj
bpy.ops.nla.bake(frame_start=1, frame_end=N, only_selected=True,
                  visual_keying=True, clear_constraints=False, clear_parents=False,
                  use_current_action=True, bake_types={'OBJECT'})
obj.driver_remove("rotation_euler", 2)   # remove the now-redundant driver after baking
```
The same applies to constraints (`FOLLOW_PATH`, `COPY_ROTATION`, etc.) — bake with `visual_keying=True` before export.

### `bpy.ops` operators are context-sensitive; prefer the data API
Many operators (mode switches, keyframe-insert-from-menu, some bake operators) check `context.area.type`/active object/mode/selection and throw `RuntimeError: ...poll() failed, context is incorrect` when invoked from a script with no "real" active viewport the way a UI click has one. Prefer `bpy.data`/direct property assignment/`keyframe_insert`/`driver_add` wherever an equivalent exists. When an operator has no data-API equivalent (`mode_set`, `nla.bake`, `rigidbody.bake_to_keyframes`), that's expected to need `bpy.ops` — just be aware it's the more fragile path.

### Edit-mode / mode-switch fragility
Building or editing armatures requires `bpy.ops.object.mode_set(mode='EDIT')` → mutate `edit_bones` → back to `mode_set(mode='OBJECT')`. Leaving an object in EDIT mode when a script call ends, or touching an unrelated object while another is mid-edit-mode, is a reliable way to leave the session in a confusing or broken state. Always mode-switch back to OBJECT before ending a call that entered EDIT mode.

## Verification

### A symmetric test object is a weak visual check
A plain cube looks nearly identical at 0°, 90°, and 180° of rotation from most camera angles, purely because of its own geometric symmetry — a screenshot taken before/after won't visibly prove a rotation animation is working even when it is. Use asymmetric geometry for visual round-trip tests (a cone, an elongated box, or add a distinguishing marker/material), and always cross-check numerically in addition to any screenshot:
```python
import math
bpy.context.scene.frame_set(24)
print("frame 24 rotation.z (deg):", math.degrees(obj.rotation_euler.z))
```

### `execute_blender_code`'s only feedback is captured stdout
There's no separate "did it work" signal — if the submitted code doesn't `print()` something, a successful-looking `{"result": "Code executed successfully: "}` response tells you nothing about what actually happened. Always print the specific thing you need confirmed (object name, keyframe count, exported file path/size), or follow up with `get_scene_info`/`get_object_info`/`get_viewport_screenshot`.

## Performance / stability

### Not truly headless — runs on Blender's main thread
`execute_blender_code` executes inside a live, windowed Blender process via a timer callback on the main thread — there's no background-mode support in this bridge. A long-running/blocking call (dense per-frame baking, heavy geometry-nodes evaluation, big sims) can stall the whole bridge until it finishes, potentially causing an MCP timeout even though Blender is still working. Keep each call small and single-purpose — one logical step per call (e.g. "add objects" → then "add constraints" → then "bake") rather than one giant script. This also happens to match the human-in-the-loop review workflow.

### Undo-stack / memory growth across a long agent session
Because each call runs as ordinary Python in the same running session, repeated operator calls accumulate in Blender's undo history over a long sequence of small `execute_blender_code` calls and can bloat memory over time. Worth being aware of in a long automated pipeline session; not a problem for short test round trips.
