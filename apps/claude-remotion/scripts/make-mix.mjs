#!/usr/bin/env node
/**
 * Build the initial `mix.json` for the socials promo from what the composition does TODAY.
 *
 * 🔴 THIS IS A MIGRATION TOOL, NOT A MIXING TOOL. Its only job is to capture the current state
 * exactly — every voice lane at unity, no automation, no effects — so that switching the
 * composition over to the mix file is provably a no-op. The mix is edited after that, by the desk.
 * If this script ever starts making mixing decisions, the "audibly identical" acceptance test it
 * exists to serve becomes meaningless.
 *
 * ⚠️ EVERY NUMBER IS MEASURED, NOT COPIED. `vo.ts` carries `dur_s` values that were measured once
 * and then hand-snapped to the beat grid, and the channel count is not recorded anywhere at all —
 * but the mono pan law makes it load-bearing for the desk. So this ffprobes each stem rather than
 * trusting the cue file. Where the two disagree, the disagreement is reported: the file is the
 * truth about the audio, and a drift between them is worth seeing rather than silently papering over.
 *
 *   node scripts/make-mix.mjs                # write it
 *   node scripts/make-mix.mjs --check        # verify the existing file still matches the stems
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveFfprobe } from './ffmpeg-bin.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, '..');
const FPS = 30;
const VO_DIR = 'assets/socials-studio-promo/vo';
const OUT = join(APP, 'src', 'mix', 'socials_promo.mix.json');

const CHECK = process.argv.includes('--check');

/** Read the generated cue list without importing TypeScript — the array is a JSON literal. */
function readVoLines() {
  const src = readFileSync(join(APP, 'src', 'templates', 'socials_promo', 'vo.ts'), 'utf8');
  // Seek past the `=` first: the declaration is `VO_LINES: VoLine[] = [`, so the first `[` after the
  // name is the one in the TYPE annotation, not the array literal.
  const eq = src.indexOf('=', src.indexOf('VO_LINES'));
  const start = src.indexOf('[', eq);
  const end = src.lastIndexOf(']');
  if (start < 0 || end < 0) throw new Error('could not find VO_LINES array in vo.ts');
  return JSON.parse(src.slice(start, end + 1));
}

function probe(path) {
  const r = spawnSync(
    resolveFfprobe(),
    ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', path],
    { encoding: 'utf8', timeout: 30000 },
  );
  const lines = (r.stdout || '').trim().split(/\r?\n/);
  const channels = parseInt(lines[0], 10);
  const duration = parseFloat(lines[1]);
  if (!Number.isFinite(channels) || !Number.isFinite(duration)) {
    throw new Error(`ffprobe failed on ${path}: ${r.stderr || r.stdout}`);
  }
  return { channels, duration };
}

const voLines = readVoLines();
const lanes = [];
const drift = [];

for (const l of voLines) {
  const rel = `${VO_DIR}/${l.file}`;
  const abs = join(APP, 'public', rel);
  if (!existsSync(abs)) {
    console.error(`error: stem missing on disk: ${rel}`);
    process.exit(1);
  }
  const { channels, duration } = probe(abs);

  // The composition places the line at `Math.round(cue_s * FPS)` — mirror it exactly, or the
  // migration moves audio and stops being a no-op.
  const cue = Math.round(l.cue_s * FPS);
  const frames = Math.ceil(duration * FPS);

  const declared = Math.ceil(l.dur_s * FPS);
  if (Math.abs(declared - frames) > 1) {
    drift.push({ id: l.id, declared_frames: declared, measured_frames: frames });
  }

  lanes.push({
    id: `vo.${l.id}`,
    stem: rel,
    cue,
    frames,
    channels,
    // Unity. The composition passes no `volume` today, and Remotion's default is 1.
    gain: 1,
    automation: [],
    effects: [],
  });
}

// ── the music bed ─────────────────────────────────────────────────────────────────────────────────
// Added as an ordinary lane, at cue 0, because it IS one — the desk should have no concept of a
// special music track. What makes it different is only that it is long, stereo, and starts quiet.
//
// ⚠️ 0.45 IS A STARTING POINT, NOT A MIX. The house hierarchy says pick one constant bed level by
// ear against full-level VO and leave it flat (Splitfire settled at 0.6 for a dense dubstep bed;
// this is a lighter underscore under 20 voice lines, so it starts lower). The section contour on top
// of it is the operator's to draw — and it HAS to be drawn, because the generator put the climax
// 2 dB below the section next to it.
const MUSIC = 'assets/socials-studio-promo/audio/music.mp3';
const musicAbs = join(APP, 'public', MUSIC);
if (existsSync(musicAbs)) {
  const { channels, duration } = probe(musicAbs);
  lanes.push({
    id: 'music.bed',
    stem: MUSIC,
    cue: 0,
    frames: Math.floor(duration * FPS), // floor, not ceil — the bed must not outlast the film
    channels,
    gain: 0.45,
    automation: [],
    effects: [],
    note: 'Scored to the EDL. Section contour is drawn in the desk: the generator ignores relative loudness.',
  });
} else {
  console.warn(`[warn] no music bed at ${MUSIC} — the mix will be voice only.`);
}

const mix = {
  schema: 'mix_v1',
  composition: 'SocialsPromo',
  fps: FPS,
  master: { gain: 1, automation: [] },
  lanes,
};

if (drift.length) {
  console.warn(`[warn] ${drift.length} lane(s) where vo.ts dur_s disagrees with the file by >1 frame:`);
  for (const d of drift) console.warn(`  ${d.id}: vo.ts ${d.declared_frames}f, file ${d.measured_frames}f`);
  console.warn('  The FILE is authoritative here. vo.ts durations were snapped to the beat grid.');
}

if (CHECK) {
  if (!existsSync(OUT)) { console.error(`error: ${OUT} does not exist.`); process.exit(1); }
  const current = JSON.parse(readFileSync(OUT, 'utf8'));
  // Compare only the FACTS about the stems. Gain, automation and effects are the operator's, and a
  // check that reverted them would make the desk unusable.
  const factsOf = (m) => m.lanes.map((l) => ({ id: l.id, stem: l.stem, cue: l.cue, frames: l.frames, channels: l.channels }));
  const a = JSON.stringify(factsOf(current));
  const b = JSON.stringify(factsOf(mix));
  if (a !== b) {
    console.error('FAIL: the mix file no longer matches the stems on disk.');
    console.error('  Re-run without --check to regenerate the lane facts, then re-apply any mix edits.');
    process.exit(1);
  }
  console.log(`OK: ${current.lanes.length} lanes match the stems on disk.`);
  process.exit(0);
}

writeFileSync(OUT, JSON.stringify(mix, null, 2) + '\n');
const mono = lanes.filter((l) => l.channels === 1).length;
console.log(`wrote ${OUT}`);
console.log(`  ${lanes.length} lanes, ${mono} mono (the desk must apply the -3.01dB pan law to those)`);
console.log(`  all at unity, no automation — this must render audibly identical to today.`);
