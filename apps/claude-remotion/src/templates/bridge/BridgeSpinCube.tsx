import React from "react";
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame, Easing } from "remotion";

// BRIDGE PROOF — the third leg: a 3D animation (SpinCube_Test) authored + rendered in an external
// engine to a PNG sequence, then composited INSIDE a Remotion video. Proves engine → Remotion
// end-to-end. Parameterised by `engine` so the SAME composite slot takes either:
//   - Blender  → public/bridge/spincube/        (transparent RGBA PNGs)
//   - Unity    → public/bridge/spincube-unity/  (solid-INK-bg PNGs from the SRP render loop)

const SEQ_FRAMES = 48; // the external render (frames 1..48)
export const BRIDGE_FRAMES = 150; // 5s @ 30fps
const clamp = { extrapolateLeft: "clamp" as const, extrapolateRight: "clamp" as const };
const MONO = "Consolas, 'Courier New', monospace";
const CYAN = "#22d3ee";
const INK = "#0a0f1c";

type Engine = "blender" | "unity";
const DIR: Record<Engine, string> = {
  blender: "bridge/spincube",
  unity: "bridge/spincube-unity",
};

export type BridgeSpinCubeProps = {
  engine?: Engine;
};

export const BridgeSpinCube: React.FC<BridgeSpinCubeProps> = ({ engine = "blender" }) => {
  const f = useCurrentFrame();
  const cubeSrc = (renderFrame: number) =>
    staticFile(`${DIR[engine]}/frame_${String(renderFrame).padStart(4, "0")}.png`);
  // loop the 48-frame engine sequence across the composition
  const bf = (f % SEQ_FRAMES) + 1;
  const intro = interpolate(f, [0, 16], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const floaty = Math.sin(f / 14) * 10; // gentle bob so the composite feels alive
  const glow = 0.5 + 0.5 * Math.sin(f / 9);
  const engineLabel = engine === "unity" ? "Unity" : "Blender";

  return (
    <AbsoluteFill style={{ backgroundColor: INK }}>
      {/* tech backdrop: radial glow + faint grid */}
      <AbsoluteFill style={{ background: `radial-gradient(60% 50% at 50% 46%, ${CYAN}1c, ${INK} 70%)` }} />
      <AbsoluteFill
        style={{
          backgroundImage:
            `repeating-linear-gradient(0deg, ${CYAN}12 0 1px, transparent 1px 68px),` +
            `repeating-linear-gradient(90deg, ${CYAN}12 0 1px, transparent 1px 68px)`,
          opacity: 0.5,
        }}
      />

      {/* pipeline caption */}
      <div style={{ position: "absolute", top: "16%", width: "100%", textAlign: "center", opacity: intro }}>
        <div style={{ fontFamily: MONO, fontSize: 30, letterSpacing: 6, color: `${CYAN}cc` }}>PROCEDURAL PIPELINE</div>
        <div style={{ fontFamily: MONO, fontWeight: 700, fontSize: 58, color: "#eaf6fb", letterSpacing: 2, marginTop: 10 }}>
          {engineLabel} <span style={{ color: CYAN }}>→</span> Remotion
        </div>
      </div>

      {/* the engine-rendered cube, composited + floating with a glow */}
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center" }}>
        <div style={{ transform: `translateY(${floaty - (1 - intro) * 40}px) scale(${0.9 + intro * 0.1})`, opacity: intro }}>
          <Img src={cubeSrc(bf)} style={{ width: 620, height: 620, filter: `drop-shadow(0 24px 40px rgba(0,0,0,0.6)) drop-shadow(0 0 ${18 * glow}px ${CYAN}66)` }} />
        </div>
      </AbsoluteFill>

      {/* proof tag */}
      <div style={{ position: "absolute", bottom: "15%", width: "100%", textAlign: "center", opacity: intro }}>
        <span style={{ fontFamily: MONO, fontSize: 30, color: "#0a0a0a", background: CYAN, padding: "10px 30px", borderRadius: 999, letterSpacing: 2 }}>
          {engine === "unity" ? "real-time engine · game-ready ✓" : "real 3D · rendered in-engine ✓"}
        </span>
      </div>
    </AbsoluteFill>
  );
};

export default BridgeSpinCube;
