import React from "react";
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame, Easing } from "remotion";

// BRIDGE — the full asset chain on a REAL asset (not the test cube):
//   gen-AI image -> Meshy (image-to-3D) -> Blender (procedural turntable, EEVEE Next,
//   film_transparent) -> PNG sequence -> composited live here in Remotion.
// Source: Meshy "Turquoise Sentinel", 18,354 tris, full PBR (baseColor/metallicRoughness/normal),
// rendered to 96 transparent frames in public/bridge/sentinel/ (one full 360, seamless loop).

export const SENTINEL_FRAMES = 192; // 6.4s @ 30fps
const clamp = { extrapolateLeft: "clamp" as const, extrapolateRight: "clamp" as const };
const MONO = "Consolas, 'Courier New', monospace";
const CYAN = "#22d3ee";
const INK = "#0a0f1c";

// Two proofs share this composite:
//   turntable — static mesh spun 360 (the asset-pipeline proof)
//   wave      — 11-bone armature + automatic weights, every bone driven by a sine
//               motion model sampled to keyframes (the PROCEDURAL ANIMATION proof)
type Variant = "turntable" | "wave" | "robot-idle" | "robot-unity" | "robot-walk";
// seq = the Blender loop length (frame seq+1 == frame 1); the comp plays SENTINEL_FRAMES total.
const VARIANTS: Record<Variant, { dir: string; seq: number; kicker: string; title: React.ReactNode; spec: string; tag: string }> = {
  turntable: {
    dir: "bridge/sentinel",
    seq: 96,
    kicker: "ASSET PIPELINE",
    title: (
      <>
        Meshy <span style={{ color: CYAN }}>→</span> Blender <span style={{ color: CYAN }}>→</span> Remotion
      </>
    ),
    spec: "18,354 tris · PBR · 96-frame procedural turntable",
    tag: "image → 3D → motion ✓",
  },
  wave: {
    dir: "bridge/sentinel-wave",
    seq: 96,
    kicker: "PROCEDURAL ANIMATION",
    title: (
      <>
        rig <span style={{ color: CYAN }}>+</span> sine motion model
      </>
    ),
    spec: "11-bone armature · auto weights · 33 sine-driven curves",
    tag: "no hand-keyed poses ✓",
  },
  "robot-idle": {
    dir: "bridge/blue-robot-idle",
    seq: 192,
    kicker: "SKELETON-FIRST PIPELINE",
    title: (
      <>
        image <span style={{ color: CYAN }}>&rarr;</span> rig <span style={{ color: CYAN }}>&rarr;</span> alive
      </>
    ),
    spec: "auto-fit rig · IK-planted feet · spring + lag motion model",
    tag: "one command from image ✓",
  },
  "robot-unity": {
    dir: "bridge/blue-robot-unity",
    seq: 192,
    kicker: "SAME CHARACTER, GAME ENGINE",
    title: (
      <>
        Blender <span style={{ color: CYAN }}>&rarr;</span> Unity <span style={{ color: CYAN }}>&rarr;</span> Remotion
      </>
    ),
    spec: "our rig + our motion, rendered by Unity URP",
    tag: "engine-native ✓",
  },
  "robot-walk": {
    dir: "bridge/blue-robot-walk",
    seq: 192,
    kicker: "PROCEDURAL WALK CYCLE",
    title: (
      <>
        planned <span style={{ color: CYAN }}>&rarr;</span> verified <span style={{ color: CYAN }}>&rarr;</span> walked
      </>
    ),
    spec: "IK-planted feet · 0.0mm foot slip · 24% double support",
    tag: "footfall plan holds on the rig ✓",
  },
};

export type BridgeSentinelProps = { variant?: Variant };

export const BridgeSentinel: React.FC<BridgeSentinelProps> = ({ variant = "turntable" }) => {
  const V = VARIANTS[variant];
  const src = (f: number) => staticFile(`${V.dir}/frame_${String(f).padStart(4, "0")}.png`);
  const SEQ_FRAMES = V.seq;
  const f = useCurrentFrame();
  const bf = (f % SEQ_FRAMES) + 1;
  const intro = interpolate(f, [0, 20], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  const glow = 0.5 + 0.5 * Math.sin(f / 11);
  const bob = Math.sin(f / 18) * 8;

  return (
    <AbsoluteFill style={{ backgroundColor: INK }}>
      {/* tech backdrop: radial pool + faint grid */}
      <AbsoluteFill style={{ background: `radial-gradient(58% 46% at 50% 54%, ${CYAN}20, ${INK} 72%)` }} />
      <AbsoluteFill
        style={{
          backgroundImage:
            `repeating-linear-gradient(0deg, ${CYAN}10 0 1px, transparent 1px 72px),` +
            `repeating-linear-gradient(90deg, ${CYAN}10 0 1px, transparent 1px 72px)`,
          opacity: 0.55,
        }}
      />

      {/* pipeline caption */}
      <div style={{ position: "absolute", top: "9%", width: "100%", textAlign: "center", opacity: intro }}>
        <div style={{ fontFamily: MONO, fontSize: 28, letterSpacing: 7, color: `${CYAN}cc` }}>{V.kicker}</div>
        <div style={{ fontFamily: MONO, fontWeight: 700, fontSize: 46, color: "#eaf6fb", letterSpacing: 1, marginTop: 12 }}>
          {V.title}
        </div>
      </div>

      {/* ground pool under the model, so it reads as standing rather than floating */}
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: "80%",
          transform: "translate(-50%,-50%)",
          width: 520,
          height: 90,
          borderRadius: "50%",
          background: `radial-gradient(50% 50% at 50% 50%, ${CYAN}38, transparent 70%)`,
          opacity: intro * 0.9,
          filter: "blur(6px)",
        }}
      />

      {/* the Blender-rendered turntable, composited on the transparent alpha */}
      <AbsoluteFill style={{ justifyContent: "center", alignItems: "center" }}>
        <div
          style={{
            transform: `translateY(${bob + (1 - intro) * 60}px) scale(${0.92 + intro * 0.08})`,
            opacity: intro,
          }}
        >
          <Img
            src={src(bf)}
            style={{
              width: 720,
              height: 960,
              filter: `drop-shadow(0 30px 46px rgba(0,0,0,0.65)) drop-shadow(0 0 ${20 * glow}px ${CYAN}55)`,
            }}
          />
        </div>
      </AbsoluteFill>

      {/* spec readout — real numbers straight off the asset */}
      <div style={{ position: "absolute", bottom: "9%", width: "100%", textAlign: "center", opacity: intro }}>
        <div style={{ fontFamily: MONO, fontSize: 25, color: `${CYAN}dd`, letterSpacing: 3, marginBottom: 16 }}>
          {V.spec}
        </div>
        <span
          style={{
            fontFamily: MONO,
            fontSize: 29,
            color: "#0a0a0a",
            background: CYAN,
            padding: "10px 30px",
            borderRadius: 999,
            letterSpacing: 2,
          }}
        >
          {V.tag}
        </span>
      </div>
    </AbsoluteFill>
  );
};

export default BridgeSentinel;
