# unity-bridge — Unity → Remotion render tool

Repeatable front-end for the **Unity leg** of the engine → Remotion bridge. It renders an
imported Unity model's `AnimationClip` to a PNG frame sequence that the Remotion
`BridgeSpinCube` composite (`engine="unity"`) loops. Replaces hand-writing the C# render
loop every time.

## What it does / doesn't do

- **Does:** take a bridge *job* (model, clip, camera, frames, output name), fill the
  committed C# render template, and emit a ready-to-run payload + the resolved output path.
- **Doesn't:** run Unity itself. The render executes **inside the live Unity Editor** via the
  MCP `execute_code` tool (needs the Editor open with *MCP for Unity → Start Server*). This
  tool is the deterministic, versioned front-end; the operator/agent feeds the payload in.

> When the standalone **C# Unity bridge** lands, swap the delivery from MCP `execute_code` to
> `Unity.exe -batchmode -executeMethod <Entry>` and keep this same job + template contract —
> the tool becomes fully headless with no other changes.

## Run

> **Needs:** a Unity Editor with [MCP for Unity](https://github.com/CoplayDev/unity-mcp) installed and
> its server started (*Window → MCP for Unity → Start Server*). The example job expects the bundled
> `examples/SpinCube_Test.fbx` imported into your Unity project at `Assets/Models/SpinCube_Test/`.
> Frames are not committed (`public/bridge/` is gitignored): run a job to produce them.

```bash
# data-driven (recommended)
node motion/tools/unity-bridge/render-clip.mjs --job motion/tools/unity-bridge/jobs/spincube.json

# or by flags (flags override --job)
node motion/tools/unity-bridge/render-clip.mjs \
  --name spincube-unity \
  --model Assets/Models/SpinCube_Test/SpinCube_Test.fbx \
  --clip Scene --frames 48 --size 512x512 --fov 32 \
  --cam 2.4,1.9,-2.8 --look 0,0.4,0 --bg 0.039,0.059,0.110,1
```

It prints the job summary, writes the payload to `.build/<name>.gen.cs`, and echoes the C#
between `BEGIN/END C# PAYLOAD` markers.

## Full loop (agent)

1. `node render-clip.mjs --job jobs/<x>.json` → get the C# payload.
2. `mcp__UnityMCP__execute_code { compiler: "codedom", code: <payload> }` → renders frames to
   `apps/claude-remotion/public/bridge/<name>/`. Expect `OK model=… clip=… mode=srp frames=N`.
3. `node render-clip.mjs --name <x> --verify` → confirm N `frame_####.png` landed.
4. Composite: `BridgeSpinCube` with `engine="unity"` (registered as `BridgeSpinCubeUnity` in
   `apps/claude-remotion/src/Root.tsx`) points at `public/bridge/spincube-unity/`. For a new
   `--name`, add a `DIR` entry + `engine` value in
   `apps/claude-remotion/src/templates/bridge/BridgeSpinCube.tsx` and register a composition.
5. `npx remotion render BridgeSpinCubeUnity previews/<x>.mp4 --concurrency=2`.

## Job fields (`jobs/*.json`)

| field | meaning | default |
|-------|---------|---------|
| `name` | output dir under `public/bridge/` (also the composite key) | — (required) |
| `model` | Unity asset path to the imported model | `Assets/Models/SpinCube_Test/SpinCube_Test.fbx` |
| `clip` | AnimationClip name; `""` = first clip in the model | `""` |
| `frames` | frames to render; sampled evenly across `clip.length`, endpoint-exclusive (clean loop) | `48` |
| `width` / `height` | render size (px) | `512` |
| `fov` | camera field of view (deg) | `32` |
| `cam` | camera position `[x,y,z]` | `[2.4,1.9,-2.8]` |
| `look` | camera LookAt target `[x,y,z]` | `[0,0.4,0]` |
| `bg` | solid background `[r,g,b(,a)]` 0–1 | `[0.039,0.059,0.110,1]` = Remotion INK `#0a0f1c` |

Keep `bg` == the Remotion composition background so the frames blend as an engine-viewport
panel (Unity frames are opaque, unlike Blender's transparent RGBA).

## Gotchas (baked into the template)

- `execute_code` uses **codedom = C#6**: no `is X y` pattern matching (use `as` + null
  checks), and always qualify `UnityEngine.Object` (ambiguous with `System.Object`).
- Body is statements-only ending in `return` — execute_code wraps it in a method, so no
  top-level class / `JsonUtility` type.
- SRP-correct render via `RenderPipeline.StandardRequest`, with a `cam.Render()` fallback for
  the built-in pipeline.
- Frames + `.build/` are **gitignored** (regenerable).
