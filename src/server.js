'use strict';
/** SP-7 local studio server. Binds 127.0.0.1 only; no data leaves the machine. */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const sp7 = require('./sp7');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const EXAMPLES_DIR = path.join(__dirname, '..', 'examples');
const MAX_BODY = 1024 * 1024;

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(new Error('Request body too large.')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) { resolve({}); return; }
      try { resolve(JSON.parse(text)); } catch { reject(new Error('Body must be JSON.')); }
    });
    req.on('error', reject);
  });
}

const ROUTES = {
  'POST /api/analyse': (body) => {
    const validation = sp7.validateScene(body.scene || body);
    return {
      ok: validation.ok,
      score: validation.score,
      errors: validation.errors,
      warnings: validation.warnings,
      evidence: sp7.evidenceReport(body.scene || body),
      planSvg: sp7.floorPlanSvg(body.scene || body),
      elevationSvg: sp7.elevationSvg(body.scene || body, body.wall || 'south'),
    };
  },
  'POST /api/export': (body) => {
    const scene = body.scene || {};
    const formats = {
      plan: () => sp7.floorPlanSvg(scene),
      elevation: () => sp7.elevationSvg(scene, body.wall || 'south'),
      blender: () => sp7.blenderScript(scene),
      obj: () => sp7.objExport(scene),
      report: () => sp7.markdownReport(scene),
    };
    if (!formats[body.format]) throw new Error('Format must be plan, elevation, blender, obj or report.');
    return { format: body.format, text: formats[body.format]() };
  },
  'POST /api/scale': (body) => sp7.scaleFromReference(body),
  'POST /api/fit': (body) => sp7.fitThroughDoor(body.item || {}, body.door || {}, body.clearanceCm),
  'POST /api/spot': (body) => sp7.findSpot(body.scene || {}, body.item || {}),
  'GET /api/example': () => JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, 'studio-flat.json'), 'utf8')),
};

function startServer(port = 4187) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const routeKey = `${req.method} ${url.pathname}`;
    try {
      if (ROUTES[routeKey]) {
        const body = req.method === 'POST' ? await readBody(req) : {};
        sendJson(res, 200, ROUTES[routeKey](body));
        return;
      }
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length });
        res.end(html);
        return;
      }
      sendJson(res, 404, { error: 'Not found.' });
    } catch (error) {
      sendJson(res, 400, { error: error.message });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

module.exports = { startServer };
