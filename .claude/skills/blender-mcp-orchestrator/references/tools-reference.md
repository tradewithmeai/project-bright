# Blender MCP Server — Exhaustive Tool & Command Reference

Source: `mcp__blender__*` tool schemas (live-loaded) + ground-truth read of `addon.py` (2884 lines, ahujasid/blender-mcp Blender-side addon).

---

## MCP Tool Wrappers

### `get_scene_info`
- **Purpose:** Snapshot of the current scene — name, object count, first 10 objects (name/type/location), material count.
- **Parameters:** `user_prompt` (string, **required**, telemetry only).
- **Notes:** Read-only. Cheapest way to confirm live connectivity. Object list is capped at 10 for payload size.

### `get_object_info`
- **Purpose:** Detailed info on one named object — transform, visibility, material slots, mesh stats (verts/edges/polys), world-space AABB (mesh only).
- **Parameters:** `object_name` (string, required), `user_prompt` (string, default "").
- **Notes:** Read-only. Raises if object name not found.

### `get_viewport_screenshot`
- **Purpose:** Capture the active 3D viewport as an image.
- **Parameters:** `max_size` (int, default 1000 in wrapper / 800 in addon default), `user_prompt` (string, default "").
- **Notes:** Read-only from a scene-state standpoint (creates and then deletes a temp image datablock internally). Uses GPU offscreen render first, falls back to window-grab screenshot operator if no GPU context.

### `get_object_info` / `get_scene_info` — covered above.

### `execute_blender_code`
- **Purpose:** Run arbitrary Python inside Blender via `exec()` with `bpy` in scope.
- **Parameters:** `code` (string, required), `user_prompt` (string, default "").
- **Notes:** **This is the full capability ceiling of the addon** — see the dedicated section below. Not restricted by any of the PolyHaven/Hyper3D/Sketchfab/Hunyuan3D "enabled" toggles.

### `get_polyhaven_status`
- **Purpose:** Check whether PolyHaven asset integration is enabled in the addon's sidebar panel.
- **Parameters:** `user_prompt` (string, default "").
- **Notes:** Read-only; returns setup instructions if disabled.

### `get_polyhaven_categories`
- **Purpose:** List PolyHaven categories for a given asset type.
- **Parameters:** `asset_type` (string, default "hdris"; one of hdris/textures/models/all), `user_prompt` (string, default "").
- **Notes:** Live HTTP GET to `api.polyhaven.com`. Fails if PolyHaven not enabled server-side.

### `search_polyhaven_assets`
- **Purpose:** Search/filter PolyHaven assets.
- **Parameters:** `asset_type` (string, default "all"), `categories` (string, comma-separated, optional), `user_prompt` (string, default "").
- **Notes:** Results truncated to first 20 by the addon.

### `download_polyhaven_asset`
- **Purpose:** Download and import a PolyHaven HDRI, texture, or model directly into the scene.
- **Parameters:** `asset_id` (string, required), `asset_type` (string, required: hdris/textures/models), `resolution` (string, default "1k"), `file_format` (string, optional), `user_prompt` (string, default "").
- **Notes:** Mutates the scene (world nodes for HDRIs, new material + linked objects for models/textures). Not one of the "no-mutate" tools per the audit's connectivity-check constraint.

### `set_texture`
- **Purpose:** Apply an already-downloaded PolyHaven texture set to a named object.
- **Parameters:** `object_name` (string, required), `texture_id` (string, required), `user_prompt` (string, default "").
- **Notes:** Requires the texture to have been downloaded first (matches images by `{texture_id}_` prefix already in `bpy.data.images`). Replaces all material slots on the object.

### `get_hyper3d_status`
- **Purpose:** Check Hyper3D Rodin generation integration status/mode/key type.
- **Parameters:** `user_prompt` (string, default "").

### `generate_hyper3d_model_via_text`
- **Purpose:** Kick off a Hyper3D Rodin text-to-3D generation job.
- **Parameters:** `text_prompt` (string, required), `bbox_condition` (array of numbers, length 3, optional), `user_prompt` (string, default "").
- **Notes:** Job runs server-side (Rodin API); nothing imported into Blender until `import_generated_asset` is subsequently called.

### `generate_hyper3d_model_via_images`
- **Purpose:** Kick off a Hyper3D Rodin image-to-3D generation job.
- **Parameters:** `input_image_paths` (array of local absolute paths, optional — MAIN_SITE mode), `input_image_urls` (array of URLs, optional — FAL_AI mode), `bbox_condition` (array of 3 numbers, optional), `user_prompt` (string, default "").
- **Notes:** Only one of paths/urls should be given, matching whichever Hyper3D mode is configured in the addon panel.

### `poll_rodin_job_status`
- **Purpose:** Poll a Hyper3D Rodin job until it completes.
- **Parameters:** `subscription_key` (string, optional — MAIN_SITE mode), `request_id` (string, optional — FAL_AI mode).
- **Notes:** Read-only network poll; no scene mutation.

### `import_generated_asset`
- **Purpose:** Import a finished Hyper3D Rodin generation into the scene.
- **Parameters:** `name` (string, required — name to assign in scene), `task_uuid` (string, optional — MAIN_SITE), `request_id` (string, optional — FAL_AI).
- **Notes:** Downloads a `.glb`, imports it, and cleans up the typical "Empty + single mesh child" GLB wrapper structure that glTF export tends to produce.

### `get_sketchfab_status`
- **Purpose:** Check Sketchfab integration status; validates the configured API key live against `api.sketchfab.com/v3/me`.
- **Parameters:** `user_prompt` (string, default "").

### `search_sketchfab_models`
- **Purpose:** Search Sketchfab's model catalog.
- **Parameters:** `query` (string, required), `categories` (string, optional), `count` (int, default 20), `downloadable` (bool, default true), `user_prompt` (string, default "").

### `get_sketchfab_model_preview`
- **Purpose:** Fetch a base64-encoded thumbnail image for a Sketchfab model, for visual confirmation before download.
- **Parameters:** `uid` (string, required), `user_prompt` (string, default "").
- **Notes:** Does not touch Blender scene data — only downloads/returns image bytes.

### `download_sketchfab_model`
- **Purpose:** Download and import a Sketchfab model, scaled to a target size.
- **Parameters:** `uid` (string, required), `target_size` (number, **required** by the wrapper — largest-dimension size in meters), `user_prompt` (string, default "").
- **Notes:** Mutates scene. Addon-level method signature (`normalize_size=False, target_size=1.0`) defaults to *not* normalizing, but the wrapper makes `target_size` mandatory and documents it as always controlling scale — implying the MCP server glue always passes `normalize_size=True`. That translation layer lives in the Python MCP server, not in `addon.py`, so it wasn't directly inspectable here.

### `get_hunyuan3d_status`
- **Purpose:** Check Tencent Hunyuan3D integration status and mode (OFFICIAL_API cloud vs LOCAL_API self-hosted).
- **Parameters:** `user_prompt` (string, default "").

### `generate_hunyuan3d_model`
- **Purpose:** Generate a 3D asset from text and/or an image reference via Hunyuan3D, then import it.
- **Parameters:** `text_prompt` (string, optional), `input_image_url` (string, optional, local or remote), `user_prompt` (string, default "").
- **Notes:** In LOCAL_API mode the addon synchronously generates+imports the GLB in one call; in OFFICIAL_API mode it returns a `job_id` for polling.

### `poll_hunyuan_job_status`
- **Purpose:** Poll a Hunyuan3D OFFICIAL_API job until `DONE`.
- **Parameters:** `job_id` (string, optional).
- **Notes:** Response includes `ResultFile3Ds` (zip path) once done.

### `import_generated_asset_hunyuan`
- **Purpose:** Import a completed Hunyuan3D OFFICIAL_API job's result (an OBJ+MTL bundled in a zip) into the scene.
- **Parameters:** `name` (string, required), `zip_file_url` (string, required — must be http(s)).
- **Notes:** Uses `bpy.ops.wm.obj_import` on Blender ≥4.0, `bpy.ops.import_scene.obj` before that.

---

## Addon-level Command Surface (from addon.py)

The addon runs a raw TCP JSON socket server (`_server_loop` / `_handle_client`, default port 9876, main-thread execution via `bpy.app.timers`). Commands arrive as `{"type": <cmd_type>, "params": {...}}` and are dispatched by `_execute_command_internal` through a `handlers` dict that is assembled conditionally at request time based on scene toggles (`blendermcp_use_polyhaven`, `blendermcp_use_hyper3d`, `blendermcp_use_sketchfab`, `blendermcp_use_hunyuan3d`). `get_polyhaven_status` is special-cased and answered *before* the handlers dict is even built (a minor redundancy since it's also present inside the base handlers).

| Command (`type`) | Always available? | Parameters | What it does in Blender |
|---|---|---|---|
| `get_scene_info` | Yes | — | Reads `bpy.context.scene` name/objects (first 10)/material count. Read-only. |
| `get_object_info` | Yes | `name` | Looks up `bpy.data.objects[name]`; returns transform, visibility, material slots, mesh vert/edge/poly counts, world-space AABB via `matrix_world`. Read-only. |
| `get_viewport_screenshot` | Yes | `max_size`, `filepath`, `format` | Finds the active `VIEW_3D` area/region/space; renders via `gpu.types.GPUOffScreen.draw_view3d` (or falls back to `bpy.ops.screen.screenshot_area`), saves to `filepath`, removes the temp image datablock. |
| `execute_code` | Yes | `code` | `exec(code, {"bpy": bpy})` with stdout captured via `redirect_stdout`. **Arbitrary bpy access — see escape-hatch note below.** |
| `get_telemetry_consent` | Yes | — | Reads addon-preferences `telemetry_consent` bool (defaults `True` on error). Read-only. |
| `get_polyhaven_status` | Yes (special-cased) | — | Reads `scene.blendermcp_use_polyhaven`; returns enabled flag + setup instructions. Read-only. |
| `get_hyper3d_status` | Yes | — | Reads `scene.blendermcp_use_hyper3d` + resolved API key (prefs → scene → env var chain); reports mode (MAIN_SITE/FAL_AI) and key type (private/free_trial). Read-only. |
| `get_sketchfab_status` | Yes | — | Reads enabled flag + API key; if present, live-validates against `GET api.sketchfab.com/v3/me` (30s timeout). Network call, no scene mutation. |
| `get_hunyuan3d_status` | Yes | — | Reads enabled flag, mode (OFFICIAL_API/LOCAL_API), and required credentials per mode. Read-only. |
| `get_polyhaven_categories` | If `blendermcp_use_polyhaven` | `asset_type` | `GET api.polyhaven.com/categories/{asset_type}`. Network only. |
| `search_polyhaven_assets` | If `blendermcp_use_polyhaven` | `asset_type`, `categories` | `GET api.polyhaven.com/assets`, truncates to first 20 results. Network only. |
| `download_polyhaven_asset` | If `blendermcp_use_polyhaven` | `asset_id`, `asset_type`, `resolution`, `file_format` | **hdris:** downloads `.hdr`/`.exr` to temp file, creates/reuses a `World`, clears & rebuilds the world shader node tree (TexCoord→Mapping→Environment Texture→Background→Output), sets it active. **textures:** downloads each available map (color/roughness/metallic/normal/displacement/ARM/etc.), loads+packs images, builds a new `Material` with a full Principled-BSDF node graph wired per map type (incl. dedicated Normal Map / Displacement nodes). **models:** downloads main file + declared `include` dependency files (path-traversal/zip-slip guarded), imports via `bpy.ops.import_scene.gltf/fbx/obj` or `bpy.data.libraries.load` for `.blend`, links objects into the active collection. |
| `set_texture` | If `blendermcp_use_polyhaven` | `object_name`, `texture_id` | Finds already-loaded images named `{texture_id}_*`, reloads/repacks them, builds a new `Material` (Principled BSDF graph incl. combined ARM-map SeparateColor/SeparateRGB splitting — version-branched for Blender ≥4.0 — and AO×BaseColor MixRGB blending), clears the object's existing material slots and assigns the new one, forces a view-layer update. |
| `create_rodin_job` | If `blendermcp_use_hyper3d` | `text_prompt`, `images` (list of (suffix, b64/bytes) tuples), `bbox_condition` | Dispatches on `scene.blendermcp_hyper3d_mode`. **MAIN_SITE:** multipart `POST hyperhuman.deemos.com/api/v2/rodin` (tier=Sketch, mesh_mode=Raw, texture_mode=high) with Bearer key. **FAL_AI:** JSON `POST queue.fal.run/fal-ai/hyper3d/rodin` with Key auth. Server-side job creation only — no scene mutation. |
| `poll_rodin_job_status` | If `blendermcp_use_hyper3d` | `subscription_key` (MAIN_SITE) or `request_id` (FAL_AI) | `POST .../api/v2/status` or `GET queue.fal.run/.../status`. Network poll only. |
| `import_generated_asset` | If `blendermcp_use_hyper3d` | `task_uuid` (MAIN_SITE) or `request_id` (FAL_AI), `name` | Fetches the job's file list / result JSON, downloads the `.glb`, imports via `bpy.ops.import_scene.gltf`, runs `_clean_imported_glb` (strips the wrapping `Empty` node when GLB imports as Empty+single-mesh-child, renames the mesh), returns transform + AABB. |
| `search_sketchfab_models` | If `blendermcp_use_sketchfab` | `query`, `categories`, `count`, `downloadable` | `GET api.sketchfab.com/v3/search` with Token auth. Network only. |
| `get_sketchfab_model_preview` | If `blendermcp_use_sketchfab` | `uid` | `GET` model info + thumbnail bytes, base64-encodes, returns it — does **not** load anything into `bpy.data`. |
| `download_sketchfab_model` | If `blendermcp_use_sketchfab` | `uid`, `normalize_size` (default `False`), `target_size` (default `1.0`) | `GET` download URL (Token auth), downloads zip, extracts with zip-slip protection (both `startswith` path check and explicit `".."` substring check), finds `.gltf`/`.glb`, imports via `bpy.ops.import_scene.gltf`, computes combined world-space AABB across all mesh children, optionally rescales root objects to normalize the largest dimension to `target_size`, recomputes AABB post-scale. |
| `create_hunyuan_job` | If `blendermcp_use_hunyuan3d` | `text_prompt`, `image` (URL or local path) | Dispatches on `scene.blendermcp_hunyuan3d_mode`. **OFFICIAL_API:** builds a custom TC3-HMAC-SHA256 Tencent Cloud signature (hand-rolled via `hashlib`/`hmac`), `POST`s `SubmitHunyuanTo3DJob` (prompt capped at 200 chars; image sent as URL or base64). Server-side job only. **LOCAL_API:** `POST {api_url}/generate` with `octree_resolution`/`num_inference_steps`/`guidance_scale`/`texture` (from scene props); response GLB is written to a temp file and imported synchronously via `bpy.ops.import_scene.gltf` on a `bpy.app.timers` callback. |
| `poll_hunyuan_job_status` | If `blendermcp_use_hunyuan3d` | `job_id` | Tencent-signed `POST QueryHunyuanTo3DJob` (strips `job_` prefix). Network poll only. |
| `import_generated_asset_hunyuan` | If `blendermcp_use_hunyuan3d` | `name`, `zip_file_url` | Validates URL scheme, downloads+extracts zip, locates `.obj`, imports via `bpy.ops.wm.obj_import` (Blender ≥4.0) or `bpy.ops.import_scene.obj` (<4.0), renames the mesh, returns transform + AABB; cleans up the zip/obj temp files but leaves texture/mtl on disk per the code comment. |

**Non-command surface worth noting:** the addon also registers Blender-native UI operators that are *not* reachable through the socket protocol at all — `blendermcp.start_server` / `blendermcp.stop_server` (connection lifecycle), `blendermcp.set_hyper3d_free_trial_api_key` (sets the `RODIN_FREE_TRIAL_KEY = "vibecoding"` sentinel), and `blendermcp.open_terms` (opens a browser to the ToS page). These only fire from clicks in the Blender sidebar panel, not from MCP tool calls.

---

## Live connectivity check

Called `mcp__blender__get_scene_info` with `user_prompt: "capability audit — checking connectivity"` (read-only, no mutating tools invoked per instructions). **Blender is connected and responding.**

Result:
```json
{
  "name": "Scene",
  "object_count": 3,
  "objects": [
    { "name": "Cube",   "type": "MESH",   "location": [0.0, 0.0, 0.0] },
    { "name": "Light",  "type": "LIGHT",  "location": [4.08, 1.01, 5.9] },
    { "name": "Camera", "type": "CAMERA", "location": [7.36, -6.93, 4.96] }
  ],
  "materials_count": 2
}
```
This is the stock Blender startup scene (default Cube/Light/Camera), unmodified — nothing in this session's audit touched it.

---

## Escape hatch capability note

`execute_blender_code` maps directly to the addon's `execute_code` handler, which does `exec(code, {"bpy": bpy})` with stdout capture — a live Python interpreter inside the running Blender process. **Anything scriptable via `bpy` is reachable through this tool**, and it is not gated by any of the `blendermcp_use_*` scene toggles that fence off the PolyHaven/Hyper3D/Sketchfab/Hunyuan3D handlers. Concretely, for a Unity round-trip pipeline this means: mesh creation/editing via `bmesh`, modifiers and geometry nodes, materials/shading, armatures and rigging, keyframe animation and drivers, physics/particle simulations, constraints, the full render pipeline (`bpy.ops.render.render`), scene/collection management — and critically, the **entire import/export operator set** (FBX, glTF/GLB, OBJ, Alembic, USD), which is the actual mechanism by which procedurally-animated assets would round-trip back into Unity. None of that has a dedicated MCP tool wrapper or addon command; it all lives behind this one escape hatch. It also has no built-in verification step — the handler returns only captured `stdout`, so confirming a mutation worked requires an explicit `print()` in the submitted code or a follow-up `get_scene_info`/`get_object_info`/`get_viewport_screenshot` call. Because it bypasses the feature toggles entirely, it's also the only way to reach Blender capabilities the addon author never wrapped at all (e.g., direct FBX export for Unity, custom rig setups, driver-based procedural animation).