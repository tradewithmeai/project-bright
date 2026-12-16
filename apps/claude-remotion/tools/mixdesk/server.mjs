#!/usr/bin/env node
/**
 * The mixing desk's local server — task #71, pass 3.
 *
 * Serves the desk page, the rough render, the stems and the mix file, and takes the mix back on
 * save. Deliberately tiny: no framework, no build, no dependency. It exists because a browser
 * cannot read or write the repo on its own, and for nothing else.
 *
 * 🔴 IT SERVES ONLY FROM INSIDE THE APP DIRECTORY. Every requested path is resolved and then checked
 * to be under `apps/claude-remotion/` before a byte is read. A local tool is still a tool with a
 * socket open, and `../../../.env` is a real request a browser can be made to send.
 *
 * ⚠️ RANGE REQUESTS ARE NOT OPTIONAL. Chrome will not scrub an mp4 it cannot range-request — it
 * either refuses to seek or re-downloads 86 MB per seek, which makes the desk unusable for the one
 * thing it is for.
 *
 *   node tools/mixdesk/server.mjs            # then open http://127.0.0.1:5056
 *   node tools/mixdesk/server.mjs --port 5056 --video out/socials_promo_v13.mp4
 */

import { createServer } from 'node:http';
import { createReadStream, existsSync, readFileSync, writeFileSync, statSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve, extname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = resolve(HERE, '..', '..');

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };

const PORT = Number(arg('--port', '5056'));
const VIDEO = arg('--video', 'out/socials_promo_v13.mp4');
const MIX = arg('--mix', 'src/mix/socials_promo.mix.json');

// The EDL, for the scrub bar's section markers. The music plan already IS the EDL — its sections are
// 1:1 with the cut's and carry exact durations — so there is no second list to keep in step.
// Read directly rather than through `safe()`: this is a server-side argument, not a browser request.
const SECTIONS = arg('--sections', join(APP, '..', '..', 'studio', 'projects', 'socials-studio-promo', 'music-plan.json'));

function readSections() {
  try {
    const plan = JSON.parse(readFileSync(resolve(SECTIONS), 'utf8'));
    let at = 0;
    return (plan.sections || []).map((s) => {
      const frames = Math.round((s.duration_ms / 1000) * 30);
      const row = { name: s.section_name, start: at, frames };
      at += frames;
      return row;
    });
  } catch {
    return [];
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

/** Resolve a repo-relative path and refuse anything that escapes the app directory. */
const safe = (rel) => {
  const abs = resolve(APP, rel.replace(/^\/+/, ''));
  if (abs !== APP && !abs.startsWith(APP + '\\') && !abs.startsWith(APP + '/')) return null;
  return abs;
};

const sendFile = (req, res, abs) => {
  const stat = statSync(abs);
  const type = MIME[extname(abs).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range;

  // Seeking in a 132s mp4 is the whole job — without 206 support the browser will not scrub.
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    const start = m[1] ? parseInt(m[1], 10) : 0;
    const end = m[2] ? parseInt(m[2], 10) : stat.size - 1;
    res.writeHead(206, {
      'Content-Type': type,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
    });
    createReadStream(abs, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
  createReadStream(abs).pipe(res);
};

const json = (res, code, obj) => {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = decodeURIComponent(url.pathname);

  try {
    // ── the desk ──────────────────────────────────────────────────────────────────────────────
    if (path === '/' || path === '/index.html') {
      return sendFile(req, res, join(HERE, 'index.html'));
    }

    // ── what to load ──────────────────────────────────────────────────────────────────────────
    if (path === '/api/session') {
      const mixAbs = safe(MIX);
      if (!mixAbs || !existsSync(mixAbs)) return json(res, 404, { error: `mix not found: ${MIX}` });
      const videoAbs = safe(VIDEO);
      return json(res, 200, {
        mix: JSON.parse(readFileSync(mixAbs, 'utf8')),
        mixPath: MIX,
        sections: readSections(),
        video: videoAbs && existsSync(videoAbs) ? `/file/${VIDEO.replace(/\\/g, '/')}` : null,
        videoPath: VIDEO,
        videoMissing: !(videoAbs && existsSync(videoAbs)),
      });
    }

    // ── save ──────────────────────────────────────────────────────────────────────────────────
    if (path === '/api/mix' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const incoming = JSON.parse(Buffer.concat(chunks).toString('utf8'));

      if (incoming.schema !== 'mix_v1') return json(res, 400, { error: 'not a mix_v1 document' });

      const abs = safe(MIX);
      if (!abs) return json(res, 400, { error: 'bad mix path' });

      // 🔴 Back up before overwriting. The mix is hand-worked and easy to ruin with one bad drag,
      // and an undo that only lives in the page dies with the tab.
      if (existsSync(abs)) copyFileSync(abs, abs + '.bak');
      writeFileSync(abs, JSON.stringify(incoming, null, 2) + '\n');
      return json(res, 200, { ok: true, path: MIX, lanes: incoming.lanes.length });
    }

    // ── a proposal, rather than a write ────────────────────────────────────────────────────────
    if (path === '/api/proposal' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const incoming = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const abs = safe(MIX);
      const current = JSON.parse(readFileSync(abs, 'utf8'));
      const out = abs.replace(/\.json$/, '.proposal.json');
      writeFileSync(out, JSON.stringify({ base: current, proposed: incoming }, null, 2) + '\n');
      return json(res, 200, { ok: true, path: relative(APP, out) });
    }

    // ── stems, video, anything else under the app dir ─────────────────────────────────────────
    if (path.startsWith('/file/')) {
      const abs = safe(path.slice('/file/'.length));
      if (!abs || !existsSync(abs)) return json(res, 404, { error: 'not found' });
      return sendFile(req, res, abs);
    }
    if (path.startsWith('/stem/')) {
      const abs = safe(join('public', path.slice('/stem/'.length)));
      if (!abs || !existsSync(abs)) return json(res, 404, { error: 'stem not found' });
      return sendFile(req, res, abs);
    }

    json(res, 404, { error: 'no route' });
  } catch (err) {
    json(res, 500, { error: String(err && err.message ? err.message : err) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const v = safe(VIDEO);
  console.log(`mix desk   http://127.0.0.1:${PORT}`);
  console.log(`  mix      ${MIX}`);
  console.log(`  video    ${VIDEO}${v && existsSync(v) ? '' : '   [MISSING - the desk will run silent-picture-less]'}`);
  console.log(`  serving  ${APP}`);
});
