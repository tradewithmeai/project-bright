---
name: unity-mcp-playbook
description: Operational lessons and gotchas for driving Unity through the CoplayDev MCP-for-Unity bridge, learned from real sessions. Use whenever operating a live Unity Editor via MCP — setup and connectivity issues, first-time-import behavior, crash-vs-clean-shutdown diagnosis, invisible-object debugging, and asset-import verification quirks that the vendor docs do not cover.
---

# Unity-MCP Playbook (independently maintained)

Hard-won operational notes from driving the CoplayDev `com.coplaydev.unity-mcp` bridge against
real Unity projects. The vendor package ships its own reference documentation covering tool
schemas and parameters; **this** file covers what actually goes wrong in practice and how to
recognise it — the failures that look like bugs in your work but aren't.

## Known Gotchas

### The bridge does not auto-start
Opening the Unity Editor — even after it fully finishes compiling and importing — does **not** start the UnityMCP HTTP bridge on its own. Open the **MCP for Unity** window inside the Editor and click **Start Server**. This is required every fresh Editor session for a project, not just the first time.

### `editor_state.advice.ready_for_tools` can be a false negative
`mcpforunity://editor/state` can report `ready_for_tools: false` with `blocking_reasons: ["stale_status"]`, and `observed_at_unix_ms` can stop advancing across repeated reads (heartbeat not ticking) even though the bridge is fully functional. Don't block indefinitely on this advisory. Verify with an actual lightweight read-only tool call instead (e.g. `read_console(action="get", count="5")`) — if that succeeds cleanly, the bridge is usable regardless of what the advisory says.

### Transient "Unable to connect" / "Connection closed" right after the server starts
Reading any `mcpforunity://` resource can return `Unable to connect. Is the computer able to access the url?` or `MCP error -32000: Connection closed` in the few seconds right as the bridge server is starting or the MCP client is reconnecting to it. Not a real failure — just retry a couple of times, a few seconds apart.

### Registering the server from Git Bash on Windows
`claude mcp add` runs fine from Git Bash, but Git Bash's MSYS path-conversion layer mangles bare single-letter flags that look like Unix paths — e.g. `cmd /c uvx some-package` gets corrupted into `cmd C:/ uvx some-package` because `/c` is auto-converted to `C:/`. If the target binary is already directly resolvable on `PATH` (check with `which <binary>` first), skip the `cmd /c` wrapper entirely and register it directly, e.g. `claude mcp add --scope local <name> uvx <package>` instead of routing through `cmd`.

### Newly registered MCP servers don't appear in an already-running session
After `claude mcp add`, the new server's tools are not available in a Claude Code session that was already running before the registration happened — the session needs a full restart (`/exit` and relaunch) before the deferred tools show up. Note that `/mcp` only reconnects servers the session *already knows about*; a server that was missing from config at session start needs the full restart.

### Registering at the wrong scope makes servers vanish between sessions
`--scope local` binds the server to one project directory. If work moves to a different folder — or the session launches from elsewhere — the server silently isn't there. Use `--scope user` for bridges you want everywhere, and verify with `claude mcp list` rather than assuming.

### A folder can contain more than one Unity project
Don't assume the Unity instance currently connected (or the first folder you find) is the one the user means. A repo can contain a leftover default-named template project (e.g. `My project`, still using Unity's default template name) sitting alongside the real, named project. Check folder structure (`ProjectSettings/`, `Assets/` contents, whether `Library/` already exists) and confirm with the user when it's ambiguous rather than guessing.

### Never suggest "just make a new project" without checking what's already there
If a project looks stuck, slow, or the Editor closed unexpectedly, the instinct to "start fresh in the Hub" is almost always wrong if a project folder already exists with real content — purchased asset packs, the user's actual scripts, matching the repo/game's name. A new Hub project is an empty template; it would abandon all of that. Verify what's actually in the folder (scripts, asset packs, `ProjectVersion.txt`) before ever floating this as an option.

### First-time import of a big project can legitimately take 30+ minutes
A project with no `Library/` cache yet, large asset-store packs, VFX Graph / Shader Graph / Visual Scripting packages, and especially a **git-based package** (like `com.coplaydev.unity-mcp` itself, resolved fresh from GitHub) can take a long time on first open. Don't treat a long wait alone as a sign of trouble — tail `Logs/Editor.log` for real progress (`Tundra build success`, ongoing `Importing 'GUID: ...'` lines) instead of assuming it's hung.

### Multiple `Unity.exe` processes are normal during import
`Get-Process -Name Unity` showing 4-5 entries during a big import is expected — the extra ones are `AssetImportWorkerHW0..N` background worker processes Unity spawns for parallel asset importing, not separate Editor instances or a leak. Confirm with `Get-CimInstance Win32_Process -Filter "Name='Unity.exe'"` and check the `-name AssetImportWorkerHW*` command-line flag to tell them apart from the real Editor process.

### Diagnosing "did Unity actually crash?"
When the Editor process disappears, check before assuming a crash:
1. **Tail `Logs/Editor.log`.** A clean, orderly shutdown shows a specific sequence: layout saved, `Input System module state changed to: ShutdownInProgress` → `Shutdown`, physics cleanup, license disconnect, `Checking for leaked weakptr: Found no leaked weakptrs`, `[Package Manager] Server process was shutdown`. A real crash instead shows an abrupt truncation, a fatal error, or a stack trace.
2. **Check Windows' Application event log** for an actual crash record: `Get-WinEvent -FilterHashtable @{LogName='Application'; Id=1000,1001; StartTime=(Get-Date).AddHours(-2)}` (wrap in try/catch — it throws when there are zero matches, which is itself informative: zero matches means no genuine Application Error/Windows Error Reporting event was logged).
3. **Check `%LOCALAPPDATA%\Temp\UnityCBMCrashes`** for an actual crash dump file. An empty folder (even with a recent mtime) means nothing was written there.

If all three point to "clean," the Editor was closed (by the user, a window action, etc.), not crashed — just relaunch it.

### `JobTempAlloc` leak warnings during import are usually Unity's own internal Search indexer, not your project
`[WorkerN] Internal: There are remaining Allocations on the JobTempAlloc. This is a leak, and will impact performance` during a bulk import is commonly triggered by Unity's own built-in Search/QuickSearch indexer (`UnityEditor.QuickSearchModule:UnityEditor.Search`) scanning many files, especially on early Unity 6 alpha builds. To confirm the source, grep the relevant `Logs/AssetImportWorkerHW*.log` for the lines immediately before the warning — if they show `ScriptedImporter/UnityEditor.QuickSearchModule...` imports, it's the Search subsystem, not user code. It's a performance-only warning (doesn't fail imports); safe to ignore, or disable background Search indexing in `Edit > Preferences > Search` if it's noisy.

### `manage_asset(action="search")` won't show what's packed inside an FBX
It only lists top-level asset files, not sub-assets embedded in a multi-object file (meshes, `AnimationClip`s, materials inside an imported `.fbx`). To actually see what a Blender/DCC export brought in, use `execute_code` with C#'s `AssetDatabase.LoadAllAssetsAtPath(path)` and iterate the returned objects — e.g. check `is AnimationClip`, read `AnimationUtility.GetCurveBindings(clip)` to confirm which properties/paths are animated.

### `import_model_file` doesn't auto-wire playback
Importing an FBX with `animation_type="generic"` (or `"humanoid"`) makes the `AnimationClip` available as a sub-asset, but the instantiated prefab does **not** get an `Animator`/legacy `Animation` component automatically attached — nothing will visibly play until you wire one up yourself. To verify a clip is correct without doing that wiring, sample it directly via `execute_code`: `clip.SampleAnimation(gameObject, time)` at a couple of known times, then read `transform.localRotation`/`localPosition` or screenshot.

### Scene View screenshots need explicit framing
`manage_camera(action="screenshot", capture_source="scene_view", view_target=X)` aims the Scene View at a target but doesn't necessarily zoom in enough to see it — a normal-sized object at default zoom can render as an apparently empty gray screenshot. Call `manage_scene(action="scene_view_frame", scene_view_target=X)` first to properly frame/zoom on the target, then take the screenshot.

### `import_model_file` silently scale-normalizes the mesh
By default the tool normalizes the imported model's largest dimension to ~1 unit by setting `ModelImporter.globalScale` to a fractional value (observed: a 40m terrain imported at `globalScale=0.025`, bounds 1×1×0.14). Fine for props; wrong for terrain/architecture where authored scale is meaningful. Fix after import via `execute_code`: get the `ModelImporter` at the asset path, set `globalScale = 1.0f`, `SaveAndReimport()` — then confirm `mesh.bounds.size` matches the authored dimensions. Alternatively pass `target_size` explicitly at import time to the size you actually want.

### Play mode barely progresses when the Editor window isn't focused
Since MCP tool calls never give the Unity window OS focus, `editor_state.editor.is_focused` is `false` for the entire session — and by default (`Application.runInBackground == false`), Unity throttles the player loop almost to a halt while unfocused. A script's `Start()`/coroutines will barely progress even after several real-world seconds (`Time.frameCount` stuck near 0, `Time.timeSinceLevelLoad` barely moving), which looks like a hang but isn't. Before testing anything time-based in Play mode (coroutines, `WaitForSeconds`, `Update` logic), set `Application.runInBackground = true` right after entering play mode via `execute_code`:
```csharp
UnityEngine.Application.runInBackground = true;
```
This is a runtime-only property change (no domain reload, no recompile) — frames immediately start progressing at normal speed. Sanity-check with `execute_code` returning `Time.frameCount`/`Time.timeSinceLevelLoad` between two calls a few seconds apart if something seems stalled; if the numbers haven't moved, this is almost certainly why.

## "My objects aren't there" — check these first

Three separate causes produce an apparently empty viewport. They are indistinguishable by
eye, so check them in this order before assuming your generation failed.

### 1. Scene Visibility hides objects in Scene View ONLY
The eye toggle in the Hierarchy suppresses rendering in the **Scene View** while the object
still renders normally in **Game view**. An MCP-driven capture from a positioned camera will
show your content perfectly while the human's viewport shows bare ground — which reads
exactly like "the generation silently failed."
```csharp
var svm = UnityEditor.SceneVisibilityManager.instance;
foreach (var g in UnityEditor.SceneManagement.EditorSceneManager.GetActiveScene().GetRootGameObjects())
    Debug.Log(g.name + " hidden=" + svm.IsHidden(g, true));
svm.ShowAll();
```

### 2. `SceneView.LookAt` animates — reads return the OLD values
By default the camera move is animated, so setting a position and immediately reading
`rotation`/`pivot` back reports the pre-move state, making it look like the assignment was
ignored. Pass `instant: true`. Also check `isRotationLocked` and `orthographic` — a Scene View
left axis-locked (gizmo shows "Right"/"Top") will refuse rotation changes.
```csharp
var v = UnityEditor.SceneView.lastActiveSceneView;
v.isRotationLocked = false; v.orthographic = false;
v.LookAt(pivot, Quaternion.Euler(20f, 32f, 0f), 240f, false, /*instant:*/ true);
```

### 3. You are looking at a different scene than you think
Especially with more than one Editor connected. Confirm before debugging anything:
```csharp
var s = UnityEditor.SceneManagement.EditorSceneManager.GetActiveScene();
Debug.Log("scene=" + s.name + " path=" + s.path);
```
New objects are created into whichever scene is **active** — which may belong to someone
else's work. Move them out with `EditorSceneManager.MoveGameObjectToScene` and save both.

## Terrain trees: two constraints that silently break Blender assets

Both produce a terrain that reports thousands of instances while showing nothing usable.

### The renderer must be on the prefab ROOT
Terrain tree instancing does **not** traverse into children. A wrapper prefab with an empty
root and the model parented beneath renders **nothing at all**. Multi-object exports
(e.g. separate branch and leaf objects) must be **joined into one mesh with submeshes** before
export — which also halves the draw calls per tree.

### Blender's FBX axis conversion is a root ROTATION, not baked geometry
Blender writes the Z-up→Y-up conversion as a rotation on the FBX root node
(`rotation = (270, 0, 0)`). Terrain instancing **overrides the root transform**, so that
rotation is discarded and every tree renders **lying on its side**. `ModelImporter
.bakeAxisConversion` does *not* fix it — it merely flips 270° to 90°.

Fix by baking the rotation into the vertex data and building the prefab yourself:
```csharp
var src = UnityEditor.AssetDatabase.LoadAssetAtPath<GameObject>(fbxPath);
var rot = src.transform.rotation;               // the importer's root rotation
var m0  = src.GetComponent<MeshFilter>().sharedMesh;
var baked = new Mesh { name = "Tree_Mesh" };
var verts = m0.vertices; var norms = m0.normals;
for (int i = 0; i < verts.Length; i++) verts[i] = rot * verts[i];
for (int i = 0; i < norms.Length; i++) norms[i] = rot * norms[i];
baked.vertices = verts; baked.normals = norms; baked.uv = m0.uv;
baked.subMeshCount = m0.subMeshCount;
for (int s = 0; s < m0.subMeshCount; s++) baked.SetTriangles(m0.GetTriangles(s), s);
baked.RecalculateBounds(); baked.RecalculateTangents();
// then: new GameObject + MeshFilter(baked) + MeshRenderer(materials), saved as the prefab
```
**Verify by checking bounds**: an upright tree has its largest extent on **Y**. If height is
on Z, it is still lying down.

## Validated Cross-Tool Round Trip: Blender → Unity

Full pipeline validated end-to-end in a real session (see the companion `blender-mcp-orchestrator` for the Blender-side half):

1. Author + bake animation in Blender, export FBX to a fixed staging path (stable filename, no version numbers, so re-runs overwrite in place).
2. `import_model_file(source_path=..., name=..., output_folder="Assets/Models/<Name>", animation_type="generic")`.
3. `read_console(types=["error","warning"])` immediately — this is where axis/scale mistakes or missing-clip problems surface.
4. `execute_code` running `AssetDatabase.LoadAllAssetsAtPath(path)` to confirm the mesh, material, and `AnimationClip` all came through with the expected curve bindings (see gotcha above — `manage_asset(search)` won't show this).
5. `manage_gameobject(action="create", prefab_path=...)` to drop it into a scene, then `manage_scene(action="scene_view_frame", ...)` + `manage_camera(action="screenshot", capture_source="scene_view")` for a human visual checkpoint.
6. If verifying without wiring an Animator: sample the clip directly via `execute_code` (`clip.SampleAnimation(gameObject, t)`) at a couple of time values and check the transform changes as expected.

## Collaborating in a shared Unity repo (lessons from working under a senior engineer)

### The project root can MOVE mid-collaboration — re-verify before every work session
A collaborator can restructure the repo (e.g. move `unity/Assets` up to root `Assets/`, delete the old subproject). After every `git pull`, confirm where the live project root is (`ProjectSettings/ProjectVersion.txt` + `Assets/` together mark it) before writing any file or assuming the connected MCP instance matches. A connected editor that has the OLD path open silently edits a dead project.

### Windows case-insensitivity: a lowercase `assets/` folder at repo root IS `Assets/`
If a repo hosts non-Unity content in a folder named `assets/`, opening the repo root in Unity on Windows adopts it as the project's `Assets/` and imports everything in it (generating `.meta` files throughout). This can be an accident (phantom project) **or a deliberate collaborator workflow** — ask before "cleaning it up"; deleting a senior engineer's intentional structure reads as fighting them.

### Follow the project's file-placement law, don't invent your own
Typical senior-engineer rules encountered: **all game files inside `Assets/` only** (even verification screenshots), **runtime-loaded files exclusively in `Assets/Resources/`**, no deprecated APIs (`WWW` banned; plain `IEnumerator` coroutine waits, no custom awaiters), 100% IL2CPP/AOT-safe runtime code (no threads/reflection/async-await; WebGL is the strictest target — pure .NET HttpClient is impossible there, UnityWebRequest wrapped in a project-owned facade class is the guaranteed transport). Record the specific project's rules in project memory and check every new file against them.

### Integrating a collaborator's force-of-history pushes
When `git push` is rejected because a collaborator pushed first: fetch, inspect what they actually changed (`git diff --name-status -M` to catch renames), then rebase your commits on top. Never revert their structural choices as a side effect; if their change breaks something (e.g. a wholesale `.gitignore` replacement dropping needed ignores), fix ADDITIVELY (append a marked section) rather than restoring your version.
