'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sp7 = require('../src/sp7');
const { handle, TOOLS } = require('../src/mcp');
const { startServer } = require('../src/server');

const example = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'studio-flat.json'), 'utf8'));
const photo = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', 'photo-measurements.json'), 'utf8'));

function room(objects, extra = {}) {
  return { name: 'Test room', room: { width: 4, depth: 3, height: 2.6 }, objects, ...extra };
}
const box = (name, x, y, w, d, h, extra = {}) => ({ name, x, y, z: 0, width: w, depth: d, height: h, ...extra });

test('units convert both ways', () => {
  assert.equal(sp7.toMetres(100, 'cm'), 1);
  assert.ok(Math.abs(sp7.toMetres(12, 'in') - 0.3048) < 1e-9);
  assert.ok(Math.abs(sp7.fromMetres(1, 'ft') - 3.28084) < 0.001);
  assert.throws(() => sp7.toMetres(1, 'yards'), /Unknown unit/);
});

test('normalise fills defaults and converts feet', () => {
  const scene = sp7.normalizeScene({
    unit: 'ft', room: { width: 10, depth: 10 },
    objects: [{ name: 'crate', width: 2, depth: 2, height: 2 }],
  });
  assert.ok(Math.abs(scene.room.width - 3.048) < 1e-9);
  assert.equal(scene.room.height, 2.6);
  assert.equal(scene.objects[0].source, 'estimated');
  assert.equal(scene.objects[0].errorCm, 5);
});

test('example scene validates clean', () => {
  const result = sp7.validateScene(example);
  assert.equal(result.ok, true, result.errors.join('; '));
  assert.equal(result.score, 100);
  assert.deepEqual(result.warnings, []);
});

test('overlap between solid objects is an error', () => {
  const result = sp7.validateScene(room([
    box('a', 0, 0, 1, 1, 1), box('b', 0.5, 0.5, 1, 1, 1),
  ]));
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /overlap/);
});

test('touching boxes do not count as overlapping', () => {
  const result = sp7.validateScene(room([
    box('a', 0, 0, 1, 1, 1), box('b', 1, 0, 1, 1, 1),
  ]));
  assert.equal(result.ok, true, result.errors.join('; '));
});

test('object sticking out of the room is an error', () => {
  const result = sp7.validateScene(room([box('wardrobe', 3.5, 0, 1, 1, 2)]));
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /sticks out/);
});

test('floating object warns, supported object does not', () => {
  const floating = sp7.validateScene(room([
    { name: 'shelf', x: 0, y: 0, z: 1.5, width: 1, depth: 0.3, height: 0.05 },
  ]));
  assert.match(floating.warnings.join(' '), /floats/);
  const supported = sp7.validateScene(room([
    box('desk', 0, 0, 1.2, 0.6, 0.74),
    { name: 'monitor', x: 0.3, y: 0.2, z: 0.74, width: 0.6, depth: 0.2, height: 0.45 },
  ]));
  assert.deepEqual(supported.warnings, []);
});

test('confidence label mismatched with error bar warns', () => {
  const result = sp7.validateScene(room([
    box('sofa', 0, 0, 2, 1, 1, { source: 'guessed', errorCm: 1 }),
    box('table', 2.5, 0, 1, 1, 1, { source: 'measured', errorCm: 25 }),
  ]));
  assert.equal(result.warnings.length, 2);
});

test('opening that does not fit its wall is an error', () => {
  const result = sp7.validateScene(room([], {
    openings: [{ name: 'door', wall: 'south', offset: 3.5, width: 0.9, height: 2.1 }],
  }));
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /does not fit/);
});

test('evidence report weights confidence by footprint', () => {
  const report = sp7.evidenceReport(example);
  assert.equal(report.objects, 8);
  assert.equal(report.bySource.measured.count, 4);
  assert.equal(report.bySource.guessed.count, 2);
  assert.equal(report.confidenceScore, 81);
  assert.equal(report.worstUncertainty.name, 'sofa');
  assert.ok(report.freeFloorPct > 40 && report.freeFloorPct < 50);
});

test('all-measured room scores 100 confidence', () => {
  const report = sp7.evidenceReport(room([
    box('bed', 0, 0, 2, 1.5, 0.5, { source: 'measured', errorCm: 1 }),
  ]));
  assert.equal(report.confidenceScore, 100);
});

test('photo scaling converts pixels with propagated error', () => {
  const result = sp7.scaleFromReference(photo);
  const sofa = result.results.find((r) => r.name === 'sofa width');
  assert.ok(Math.abs(sofa.sizeM - 1.9) < 0.02, `sofa ${sofa.sizeM}`);
  assert.ok(sofa.errorCm > 0 && sofa.errorCm < 8);
  assert.match(result.note, /parallel/);
});

test('photo scaling rejects a zero reference', () => {
  assert.throws(() => sp7.scaleFromReference({ referencePx: 0, referenceReal: 2, measurements: [] }), /referencePx/);
});

test('door fit finds the right orientation', () => {
  const result = sp7.fitThroughDoor(
    { width: 1.8, depth: 0.85, height: 0.8 },
    { width: 0.82, height: 2.04 },
  );
  assert.equal(result.fits, true);
  assert.equal(result.best.travel, 'width');
});

test('door fit refuses an item that cannot pass', () => {
  const result = sp7.fitThroughDoor(
    { width: 2.2, depth: 1.1, height: 1.05 },
    { width: 0.82, height: 2.04 },
  );
  assert.equal(result.fits, false);
  assert.equal(result.best, null);
});

test('findSpot locates free floor and respects blockers', () => {
  const result = sp7.findSpot(example, { width: 0.8, depth: 0.8, height: 0.7 });
  assert.equal(result.fits, true);
  const scene = sp7.normalizeScene(example);
  for (const spot of result.spots) {
    const w = spot.rotated ? 0.8 : 0.8;
    const candidate = { x: spot.x, y: spot.y, z: 0, width: w, depth: 0.8, height: 0.7 };
    for (const o of scene.objects) {
      assert.ok(sp7.overlapVolume(candidate, o) <= 0.0005, `spot overlaps ${o.name}`);
    }
  }
});

test('findSpot reports honestly when nothing fits', () => {
  const result = sp7.findSpot(room([box('bed', 0, 0, 4, 3, 0.5)]), { width: 1, depth: 1, height: 1 });
  assert.equal(result.fits, false);
  assert.deepEqual(result.spots, []);
});

test('floor plan SVG carries labels, legend and escaped names', () => {
  const svg = sp7.floorPlanSvg(room([box('a<b', 0, 0, 1, 1, 1, { source: 'guessed' })]));
  assert.match(svg, /^<svg/);
  assert.match(svg, /a&lt;b/);
  assert.match(svg, /guessed/);
  assert.match(svg, /4 m/);
});

test('elevation SVG draws openings on the chosen wall', () => {
  const svg = sp7.elevationSvg(example, 'north');
  assert.match(svg, /north wall/);
  assert.match(svg, /window/);
  assert.throws(() => sp7.elevationSvg(example, 'up'), /Wall must be/);
});

test('Blender script labels every object with source and error', () => {
  const script = sp7.blenderScript(example);
  assert.match(script, /import bpy/);
  assert.match(script, /"sp7_source"/);
  assert.match(script, /box\("sofa"/);
  assert.match(script, /source="guessed", error_cm=15/);
  assert.match(script, /ROOM_W, ROOM_D, ROOM_H = 4\.2, 3\.6, 2\.6/);
});

test('OBJ export has one named object per item plus floor', () => {
  const obj = sp7.objExport(example);
  const objects = obj.split('\n').filter((l) => l.startsWith('o '));
  assert.equal(objects.length, 9);
  assert.ok(objects.includes('o floor'));
  const faces = obj.split('\n').filter((l) => l.startsWith('f '));
  assert.equal(faces.length, 9 * 6);
});

test('Markdown report states confidence and the guessed items', () => {
  const report = sp7.markdownReport(example);
  assert.match(report, /Confidence: \*\*81\/100\*\*/);
  assert.match(report, /\| sofa \|/);
  assert.match(report, /bounding boxes/);
});

test('MCP server lists tools and answers calls', () => {
  const list = handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(list.result.tools.length, TOOLS.length);
  const call = handle({
    jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'evidence_report', arguments: { scene: example } },
  });
  const payload = JSON.parse(call.result.content[0].text);
  assert.equal(payload.confidenceScore, 81);
  const bad = handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'nope' } });
  assert.equal(bad.error.code, -32602);
});

test('studio server serves the page and analysis API', async () => {
  const server = await startServer(0);
  try {
    const { port } = server.address();
    const page = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /SP-7 studio/);
    const res = await fetch(`http://127.0.0.1:${port}/api/analyse`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene: example, wall: 'north' }),
    });
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.match(data.planSvg, /^<svg/);
    assert.equal(data.evidence.confidenceScore, 81);
    const missing = await fetch(`http://127.0.0.1:${port}/nope`);
    assert.equal(missing.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
