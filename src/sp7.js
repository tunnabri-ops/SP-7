'use strict';
/**
 * SP-7 core: rebuild a real room at real size from measurements, and keep
 * an honest label on every number — measured, estimated, or guessed.
 *
 * A scene is plain JSON. Coordinates are metres after normalisation:
 * x runs east (0..room.width), y runs north (0..room.depth), z is up.
 * An object's x/y/z is its minimum corner; width/depth/height extend
 * east, north and up. Everything is an axis-aligned box on purpose:
 * that is what a tape measure, a floor plan and a first Blender blockout
 * actually need. Curved or angled furniture is approximated by its
 * bounding box, and the README says so.
 */

const UNITS = { m: 1, cm: 0.01, mm: 0.001, ft: 0.3048, in: 0.0254 };
const SOURCES = ['measured', 'estimated', 'guessed'];
const DEFAULT_ERROR_CM = { measured: 1, estimated: 5, guessed: 15 };
const SOURCE_WEIGHT = { measured: 1, estimated: 0.65, guessed: 0.3 };
const SOURCE_COLOUR = { measured: '#2e7d4f', estimated: '#c98a1b', guessed: '#b3402e' };
const EPS = 1e-9;

function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function round(v, places = 3) {
  const f = 10 ** places;
  return Math.round(v * f) / f;
}
function esc(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function toMetres(value, unit = 'm') {
  if (!isNum(value)) throw new Error(`Expected a number, got ${JSON.stringify(value)}.`);
  const factor = UNITS[unit];
  if (!factor) throw new Error(`Unknown unit "${unit}". Use one of: ${Object.keys(UNITS).join(', ')}.`);
  return value * factor;
}
function fromMetres(value, unit = 'm') {
  const factor = UNITS[unit];
  if (!factor) throw new Error(`Unknown unit "${unit}". Use one of: ${Object.keys(UNITS).join(', ')}.`);
  return value / factor;
}
function fmtM(value) {
  if (!isNum(value)) return '?';
  return `${round(value, 2)} m`;
}

/**
 * Normalise a scene to metres with defaults filled in. Throws on shapes
 * that cannot be interpreted at all; softer problems (overlaps, objects
 * outside the room) are left for validateScene to report.
 */
function normalizeScene(scene) {
  if (!scene || typeof scene !== 'object') throw new Error('Scene must be a JSON object.');
  const unit = scene.unit || 'm';
  if (!UNITS[unit]) throw new Error(`Unknown unit "${unit}". Use one of: ${Object.keys(UNITS).join(', ')}.`);
  const roomIn = scene.room || {};
  const room = {
    width: toMetres(roomIn.width, unit),
    depth: toMetres(roomIn.depth, unit),
    height: isNum(roomIn.height) ? toMetres(roomIn.height, unit) : 2.6,
  };
  const objects = (scene.objects || []).map((o, i) => {
    const source = SOURCES.includes(o.source) ? o.source : 'estimated';
    return {
      name: String(o.name || `object-${i + 1}`),
      kind: o.kind ? String(o.kind) : 'furniture',
      x: toMetres(isNum(o.x) ? o.x : 0, unit),
      y: toMetres(isNum(o.y) ? o.y : 0, unit),
      z: toMetres(isNum(o.z) ? o.z : 0, unit),
      width: toMetres(o.width, unit),
      depth: toMetres(o.depth, unit),
      height: toMetres(o.height, unit),
      source,
      errorCm: isNum(o.errorCm) ? o.errorCm : DEFAULT_ERROR_CM[source],
      colour: typeof o.colour === 'string' ? o.colour : (typeof o.color === 'string' ? o.color : null),
      note: o.note ? String(o.note) : null,
    };
  });
  const openings = (scene.openings || []).map((o, i) => ({
    name: String(o.name || `opening-${i + 1}`),
    wall: ['north', 'south', 'east', 'west'].includes(o.wall) ? o.wall : 'south',
    offset: toMetres(isNum(o.offset) ? o.offset : 0, unit),
    width: toMetres(o.width, unit),
    height: toMetres(o.height, unit),
    sill: toMetres(isNum(o.sill) ? o.sill : 0, unit),
    source: SOURCES.includes(o.source) ? o.source : 'estimated',
  }));
  return { name: String(scene.name || 'Untitled room'), unit: 'm', room, objects, openings };
}

/** Axis-aligned box overlap volume in m³ (0 when they only touch). */
function overlapVolume(a, b) {
  const dx = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const dy = Math.min(a.y + a.depth, b.y + b.depth) - Math.max(a.y, b.y);
  const dz = Math.min(a.z + a.height, b.z + b.height) - Math.max(a.z, b.z);
  if (dx <= EPS || dy <= EPS || dz <= EPS) return 0;
  return dx * dy * dz;
}

function footprintOverlap(a, b) {
  const dx = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const dy = Math.min(a.y + a.depth, b.y + b.depth) - Math.max(a.y, b.y);
  return dx > EPS && dy > EPS ? dx * dy : 0;
}

/**
 * Validate a scene. Errors are physically impossible or unusable;
 * warnings are things a careful measurer would double-check.
 * Score starts at 100 and loses points per finding.
 */
function validateScene(input) {
  const scene = normalizeScene(input);
  const { room, objects, openings } = scene;
  const errors = [];
  const warnings = [];
  if (room.width <= 0 || room.depth <= 0 || room.height <= 0) {
    errors.push('Room width, depth and height must all be positive.');
  }
  const seen = new Set();
  for (const o of objects) {
    if (seen.has(o.name)) warnings.push(`Duplicate object name "${o.name}" — exports will be hard to tell apart.`);
    seen.add(o.name);
    if (o.width <= 0 || o.depth <= 0 || o.height <= 0) {
      errors.push(`"${o.name}" has a non-positive size (${fmtM(o.width)} × ${fmtM(o.depth)} × ${fmtM(o.height)}).`);
      continue;
    }
    if (o.x < -EPS || o.y < -EPS || o.z < -EPS
      || o.x + o.width > room.width + EPS
      || o.y + o.depth > room.depth + EPS
      || o.z + o.height > room.height + EPS) {
      errors.push(`"${o.name}" sticks out of the room (x ${fmtM(o.x)}..${fmtM(o.x + o.width)}, `
        + `y ${fmtM(o.y)}..${fmtM(o.y + o.depth)}, top ${fmtM(o.z + o.height)}; `
        + `room is ${fmtM(room.width)} × ${fmtM(room.depth)} × ${fmtM(room.height)}).`);
    }
    if (o.errorCm < 0) errors.push(`"${o.name}" has a negative errorCm.`);
    if (o.source === 'measured' && o.errorCm > 10) {
      warnings.push(`"${o.name}" is labelled measured but carries ±${o.errorCm} cm — that reads more like an estimate.`);
    }
    if (o.source === 'guessed' && o.errorCm < 5) {
      warnings.push(`"${o.name}" is labelled guessed but claims ±${o.errorCm} cm — guesses are rarely that tight.`);
    }
    if (o.z > 0.02) {
      const supported = objects.some((other) => other !== o
        && Math.abs((other.z + other.height) - o.z) <= 0.03
        && footprintOverlap(o, other) > 0.25 * o.width * o.depth);
      if (!supported) {
        warnings.push(`"${o.name}" floats ${fmtM(o.z)} above the floor with nothing under most of it — wall-mounted, or a wrong z?`);
      }
    }
  }
  for (let i = 0; i < objects.length; i += 1) {
    for (let j = i + 1; j < objects.length; j += 1) {
      const v = overlapVolume(objects[i], objects[j]);
      if (v > 0.001) {
        errors.push(`"${objects[i].name}" and "${objects[j].name}" overlap by ${round(v, 3)} m³ — two solid things cannot share that space.`);
      }
    }
  }
  for (const op of openings) {
    const wallLength = (op.wall === 'north' || op.wall === 'south') ? room.width : room.depth;
    if (op.width <= 0 || op.height <= 0) errors.push(`Opening "${op.name}" has a non-positive size.`);
    if (op.offset < -EPS || op.offset + op.width > wallLength + EPS) {
      errors.push(`Opening "${op.name}" does not fit on the ${op.wall} wall (${fmtM(wallLength)} long).`);
    }
    if (op.sill + op.height > room.height + EPS) {
      errors.push(`Opening "${op.name}" reaches ${fmtM(op.sill + op.height)}, above the ${fmtM(room.height)} ceiling.`);
    }
  }
  const score = Math.max(0, 100 - errors.length * 18 - warnings.length * 5);
  return { ok: errors.length === 0, score, errors, warnings, scene };
}

/**
 * The evidence report: how much of this room is measured fact and how
 * much is a guess, weighted by footprint so a guessed wardrobe counts
 * for more than a guessed mug.
 */
function evidenceReport(input) {
  const scene = normalizeScene(input);
  const { room, objects } = scene;
  const bySource = {};
  for (const s of SOURCES) bySource[s] = { count: 0, footprint: 0, volume: 0, names: [] };
  let footprint = 0;
  let volume = 0;
  let weighted = 0;
  let worst = null;
  for (const o of objects) {
    const fp = Math.max(0, o.width) * Math.max(0, o.depth);
    const vol = fp * Math.max(0, o.height);
    // Floor footprint only counts things standing on (or near) the floor.
    const floorFp = o.z <= 0.02 ? fp : 0;
    footprint += floorFp;
    volume += vol;
    weighted += fp * SOURCE_WEIGHT[o.source];
    const bucket = bySource[o.source];
    bucket.count += 1;
    bucket.footprint = round(bucket.footprint + fp, 3);
    bucket.volume = round(bucket.volume + vol, 3);
    bucket.names.push(o.name);
    if (!worst || o.errorCm > worst.errorCm) worst = { name: o.name, errorCm: o.errorCm, source: o.source };
  }
  const totalFp = objects.reduce((sum, o) => sum + Math.max(0, o.width) * Math.max(0, o.depth), 0);
  const floorArea = room.width * room.depth;
  const confidence = totalFp > EPS ? Math.round((weighted / totalFp) * 100) : 100;
  return {
    name: scene.name,
    room: {
      width: round(room.width), depth: round(room.depth), height: round(room.height),
      floorArea: round(floorArea, 2), volume: round(floorArea * room.height, 2),
    },
    objects: objects.length,
    bySource,
    floorFootprint: round(footprint, 2),
    freeFloor: round(Math.max(0, floorArea - footprint), 2),
    freeFloorPct: floorArea > EPS ? round((Math.max(0, floorArea - footprint) / floorArea) * 100, 1) : 0,
    objectVolume: round(volume, 2),
    confidenceScore: confidence,
    worstUncertainty: worst,
    verdict: confidence >= 85 ? 'Mostly measured — safe to plan furniture against.'
      : confidence >= 60 ? 'Workable, but re-measure the guessed items before buying anything fitted.'
        : 'Mostly guesses — treat sizes as a sketch, not a plan.',
  };
}

/**
 * Turn pixel measurements from a photo into real sizes using one known
 * reference in the same shot (a door, a floor tile, a book). Error
 * propagates in quadrature from the reference and each measurement.
 * This assumes the measured edge is roughly parallel to the reference
 * and at a similar depth — the report says so, because perspective is
 * exactly where photo measuring lies to you.
 */
function scaleFromReference(input) {
  const {
    referencePx, referenceReal, unit = 'm',
    referencePxError = 2, referenceRealErrorCm = 1, measurements = [],
  } = input || {};
  if (!isNum(referencePx) || referencePx <= 0) throw new Error('referencePx must be a positive number of pixels.');
  const refRealM = toMetres(referenceReal, unit);
  if (refRealM <= 0) throw new Error('referenceReal must be positive.');
  const metresPerPx = refRealM / referencePx;
  const refRelErr = Math.sqrt(
    (referencePxError / referencePx) ** 2
    + ((referenceRealErrorCm / 100) / refRealM) ** 2,
  );
  const results = measurements.map((m) => {
    if (!isNum(m.px) || m.px <= 0) throw new Error(`Measurement "${m.name || '?'}" needs a positive px value.`);
    const pxError = isNum(m.pxError) ? m.pxError : 2;
    const size = m.px * metresPerPx;
    const relErr = Math.sqrt(refRelErr ** 2 + (pxError / m.px) ** 2);
    const errorCm = size * relErr * 100;
    return {
      name: String(m.name || 'measurement'),
      px: m.px,
      sizeM: round(size, 3),
      sizeCm: round(size * 100, 1),
      errorCm: round(errorCm, 1),
      source: errorCm <= 2 ? 'measured' : errorCm <= 8 ? 'estimated' : 'guessed',
    };
  });
  return {
    metresPerPx: round(metresPerPx, 5),
    referenceRelErrorPct: round(refRelErr * 100, 2),
    results,
    note: 'Valid only for edges roughly parallel to the reference at a similar depth. '
      + 'Anything much nearer or farther from the camera needs its own reference.',
  };
}

/**
 * Will a boxed item pass through a doorway? Tries every orientation:
 * one dimension travels through, the other two must clear the opening
 * (minus a handling clearance on each side).
 */
function fitThroughDoor(item, door, clearanceCm = 1) {
  const dims = [item.width, item.depth, item.height].map((v) => toMetres(v, item.unit || 'm'));
  if (dims.some((d) => !(d > 0))) throw new Error('Item width, depth and height must be positive.');
  const doorW = toMetres(door.width, door.unit || 'm');
  const doorH = toMetres(door.height, door.unit || 'm');
  const c = clearanceCm / 100;
  const names = ['width', 'depth', 'height'];
  const orientations = [];
  for (let travel = 0; travel < 3; travel += 1) {
    const rest = dims.filter((_, i) => i !== travel);
    for (const [across, up] of [rest, [rest[1], rest[0]]]) {
      orientations.push({
        travel: names[travel],
        acrossM: round(across), upM: round(up),
        fits: across + 2 * c <= doorW + EPS && up + c <= doorH + EPS,
        marginCm: round(Math.min(doorW - across, doorH - up) * 100, 1),
      });
    }
  }
  const best = orientations.filter((o) => o.fits).sort((a, b) => b.marginCm - a.marginCm)[0] || null;
  return {
    fits: Boolean(best),
    best,
    orientations,
    door: { widthM: round(doorW), heightM: round(doorH) },
    note: best
      ? `Carry it with the ${best.travel} pointing through the door; ${best.marginCm} cm of margin at the tightest point.`
      : 'No straight orientation clears this doorway. Tilting in a hallway might, but that is not something to promise.',
  };
}

/**
 * Find floor spots where a new item fits without overlapping anything
 * standing on the floor. Grid search, both rotations, spots nearest a
 * wall first (furniture usually lives against one).
 */
function findSpot(input, item, options = {}) {
  const scene = normalizeScene(input);
  const step = isNum(options.step) ? options.step : 0.1;
  const limit = isNum(options.limit) ? options.limit : 5;
  const w0 = toMetres(item.width, item.unit || 'm');
  const d0 = toMetres(item.depth, item.unit || 'm');
  const h = isNum(item.height) ? toMetres(item.height, item.unit || 'm') : 1;
  const blockers = scene.objects.filter((o) => o.z < h && o.z + o.height > 0);
  const spots = [];
  for (const rotated of [false, true]) {
    const w = rotated ? d0 : w0;
    const d = rotated ? w0 : d0;
    if (w > scene.room.width + EPS || d > scene.room.depth + EPS) continue;
    for (let x = 0; x + w <= scene.room.width + EPS; x += step) {
      for (let y = 0; y + d <= scene.room.depth + EPS; y += step) {
        const box = { x: round(x, 3), y: round(y, 3), z: 0, width: w, depth: d, height: h };
        if (blockers.some((b) => overlapVolume(box, b) > 0.0005)) continue;
        const wallGap = Math.min(box.x, box.y,
          scene.room.width - (box.x + w), scene.room.depth - (box.y + d));
        spots.push({ x: box.x, y: box.y, rotated, wallGapM: round(wallGap, 2) });
      }
    }
  }
  // Dedupe near-identical neighbours, keep the wall-hugging ones.
  spots.sort((a, b) => a.wallGapM - b.wallGapM);
  const kept = [];
  for (const s of spots) {
    if (kept.some((k) => k.rotated === s.rotated
      && Math.abs(k.x - s.x) < 0.35 && Math.abs(k.y - s.y) < 0.35)) continue;
    kept.push(s);
    if (kept.length >= limit) break;
  }
  return {
    fits: kept.length > 0,
    item: { widthM: round(w0), depthM: round(d0), heightM: round(h) },
    spots: kept,
    note: kept.length
      ? 'Positions are the item\'s south-west corner, in metres from the room\'s south-west corner.'
      : 'No floor spot fits this item without overlapping something already there.',
  };
}

function svgOpen(width, height, title) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" `
    + `width="${width}" height="${height}" role="img" aria-label="${esc(title)}">\n`
    + `<rect width="${width}" height="${height}" fill="#f7f5f0"/>\n`;
}

/** Top-down floor plan as a standalone SVG string. */
function floorPlanSvg(input, options = {}) {
  const scene = normalizeScene(input);
  const scale = isNum(options.scale) ? options.scale : 110; // px per metre
  const pad = 64;
  const W = Math.ceil(scene.room.width * scale) + pad * 2;
  const H = Math.ceil(scene.room.depth * scale) + pad * 2 + 34;
  const px = (x) => round(pad + x * scale, 1);
  const py = (y) => round(pad + (scene.room.depth - y) * scale, 1); // north up
  const parts = [svgOpen(W, H, `Floor plan of ${scene.name}`)];
  parts.push(`<text x="${pad}" y="30" font-family="sans-serif" font-size="17" font-weight="bold" fill="#222">${esc(scene.name)} — floor plan</text>`);
  // 0.5 m grid
  for (let gx = 0.5; gx < scene.room.width; gx += 0.5) {
    parts.push(`<line x1="${px(gx)}" y1="${py(0)}" x2="${px(gx)}" y2="${py(scene.room.depth)}" stroke="#e3ded2" stroke-width="1"/>`);
  }
  for (let gy = 0.5; gy < scene.room.depth; gy += 0.5) {
    parts.push(`<line x1="${px(0)}" y1="${py(gy)}" x2="${px(scene.room.width)}" y2="${py(gy)}" stroke="#e3ded2" stroke-width="1"/>`);
  }
  parts.push(`<rect x="${px(0)}" y="${py(scene.room.depth)}" width="${round(scene.room.width * scale, 1)}" `
    + `height="${round(scene.room.depth * scale, 1)}" fill="#fffdf8" fill-opacity="0.55" stroke="#333" stroke-width="3"/>`);
  // Openings drawn as gaps with a label.
  for (const op of scene.openings) {
    let x1; let y1; let x2; let y2;
    if (op.wall === 'south') { x1 = px(op.offset); x2 = px(op.offset + op.width); y1 = y2 = py(0); }
    else if (op.wall === 'north') { x1 = px(op.offset); x2 = px(op.offset + op.width); y1 = y2 = py(scene.room.depth); }
    else if (op.wall === 'west') { y1 = py(op.offset); y2 = py(op.offset + op.width); x1 = x2 = px(0); }
    else { y1 = py(op.offset); y2 = py(op.offset + op.width); x1 = x2 = px(scene.room.width); }
    parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#f7f5f0" stroke-width="7"/>`);
    parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#7a6a4f" stroke-width="2" stroke-dasharray="5 3"/>`);
  }
  const sorted = [...scene.objects].sort((a, b) => a.z - b.z);
  for (const o of sorted) {
    const colour = o.colour || SOURCE_COLOUR[o.source];
    const x = px(o.x); const y = py(o.y + o.depth);
    const w = round(o.width * scale, 1); const h = round(o.depth * scale, 1);
    parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${esc(colour)}" fill-opacity="${o.z > 0.02 ? 0.35 : 0.72}" stroke="${esc(colour)}" stroke-width="1.5" rx="2">`
      + `<title>${esc(o.name)} — ${esc(o.source)} ±${o.errorCm} cm</title></rect>`);
    if (w > 44 && h > 22) {
      parts.push(`<text x="${round(x + w / 2, 1)}" y="${round(y + h / 2 - 2, 1)}" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#fff">${esc(o.name)}</text>`);
      parts.push(`<text x="${round(x + w / 2, 1)}" y="${round(y + h / 2 + 11, 1)}" text-anchor="middle" font-family="sans-serif" font-size="9" fill="#fff">${round(o.width, 2)}×${round(o.depth, 2)} m</text>`);
    }
  }
  // Dimension labels + north arrow + legend.
  parts.push(`<text x="${px(scene.room.width / 2)}" y="${py(0) + 22}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#333">${fmtM(scene.room.width)}</text>`);
  parts.push(`<text x="${px(0) - 10}" y="${py(scene.room.depth / 2)}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#333" transform="rotate(-90 ${px(0) - 10} ${py(scene.room.depth / 2)})">${fmtM(scene.room.depth)}</text>`);
  parts.push(`<text x="${W - pad + 18}" y="${pad - 14}" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="bold" fill="#333">N</text>`);
  parts.push(`<path d="M ${W - pad + 18} ${pad + 16} l -6 14 h 12 z" fill="#333"/>`);
  let lx = pad;
  for (const s of SOURCES) {
    parts.push(`<rect x="${lx}" y="${H - 24}" width="12" height="12" fill="${SOURCE_COLOUR[s]}" rx="2"/>`);
    parts.push(`<text x="${lx + 17}" y="${H - 14}" font-family="sans-serif" font-size="11" fill="#333">${s}</text>`);
    lx += 17 + s.length * 7 + 18;
  }
  parts.push('</svg>\n');
  return parts.join('\n');
}

/** Wall elevation as a standalone SVG string. */
function elevationSvg(input, wall = 'south', options = {}) {
  const scene = normalizeScene(input);
  if (!['north', 'south', 'east', 'west'].includes(wall)) {
    throw new Error('Wall must be north, south, east or west.');
  }
  const horizontal = wall === 'north' || wall === 'south';
  const length = horizontal ? scene.room.width : scene.room.depth;
  const scale = isNum(options.scale) ? options.scale : 110;
  const pad = 56;
  const W = Math.ceil(length * scale) + pad * 2;
  const H = Math.ceil(scene.room.height * scale) + pad * 2 + 20;
  const px = (v) => round(pad + v * scale, 1);
  const pz = (v) => round(pad + (scene.room.height - v) * scale, 1);
  const parts = [svgOpen(W, H, `${wall} wall elevation of ${scene.name}`)];
  parts.push(`<text x="${pad}" y="30" font-family="sans-serif" font-size="16" font-weight="bold" fill="#222">${esc(scene.name)} — ${wall} wall</text>`);
  parts.push(`<rect x="${px(0)}" y="${pz(scene.room.height)}" width="${round(length * scale, 1)}" `
    + `height="${round(scene.room.height * scale, 1)}" fill="#fffdf8" stroke="#333" stroke-width="3"/>`);
  for (const op of scene.openings.filter((o) => o.wall === wall)) {
    parts.push(`<rect x="${px(op.offset)}" y="${pz(op.sill + op.height)}" width="${round(op.width * scale, 1)}" `
      + `height="${round(op.height * scale, 1)}" fill="#cfe3ef" stroke="#7a6a4f" stroke-width="2"/>`);
    parts.push(`<text x="${px(op.offset + op.width / 2)}" y="${pz(op.sill + op.height) - 5}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#555">${esc(op.name)}</text>`);
  }
  const nearWall = (o) => {
    if (wall === 'south') return o.y;
    if (wall === 'north') return scene.room.depth - (o.y + o.depth);
    if (wall === 'west') return o.x;
    return scene.room.width - (o.x + o.width);
  };
  const sorted = [...scene.objects].sort((a, b) => nearWall(b) - nearWall(a));
  for (const o of sorted) {
    const start = horizontal ? o.x : o.y;
    const span = horizontal ? o.width : o.depth;
    const colour = o.colour || SOURCE_COLOUR[o.source];
    const opacity = nearWall(o) < 0.6 ? 0.8 : 0.3;
    parts.push(`<rect x="${px(start)}" y="${pz(o.z + o.height)}" width="${round(span * scale, 1)}" `
      + `height="${round(o.height * scale, 1)}" fill="${esc(colour)}" fill-opacity="${opacity}" stroke="${esc(colour)}" stroke-width="1.5" rx="2">`
      + `<title>${esc(o.name)} — ${esc(o.source)} ±${o.errorCm} cm</title></rect>`);
    if (span * scale > 40) {
      parts.push(`<text x="${px(start + span / 2)}" y="${pz(o.z + o.height) - 4}" text-anchor="middle" font-family="sans-serif" font-size="10" fill="#333">${esc(o.name)}</text>`);
    }
  }
  parts.push(`<text x="${px(length / 2)}" y="${pz(0) + 22}" text-anchor="middle" font-family="sans-serif" font-size="12" fill="#333">${fmtM(length)} wide × ${fmtM(scene.room.height)} high</text>`);
  parts.push('</svg>\n');
  return parts.join('\n');
}

function pyStr(text) {
  return JSON.stringify(String(text));
}

/**
 * A Blender Python script that rebuilds the room as labelled boxes at
 * real size. Confidence becomes a custom property and a material, so a
 * guessed wardrobe is visibly a guess inside Blender too.
 */
function blenderScript(input) {
  const scene = normalizeScene(input);
  const lines = [
    '# Generated by SP-7 — room rebuilt at real size (metres).',
    `# Scene: ${scene.name.replace(/\n/g, ' ')}`,
    '# Every object carries "sp7_source" (measured/estimated/guessed) and',
    '# "sp7_error_cm" custom properties. Boxes are bounding boxes.',
    'import bpy',
    '',
    'bpy.ops.object.select_all(action="SELECT")',
    'bpy.ops.object.delete(use_global=False)',
    'for block in (bpy.data.meshes, bpy.data.cameras, bpy.data.lights):',
    '    for item in list(block):',
    '        block.remove(item)',
    '',
    'def material(name, rgba):',
    '    mat = bpy.data.materials.new(name)',
    '    mat.diffuse_color = rgba',
    '    return mat',
    '',
    'MATERIALS = {',
    '    "measured": material("sp7_measured", (0.18, 0.49, 0.31, 1.0)),',
    '    "estimated": material("sp7_estimated", (0.79, 0.54, 0.11, 1.0)),',
    '    "guessed": material("sp7_guessed", (0.70, 0.25, 0.18, 1.0)),',
    '    "room": material("sp7_room", (0.92, 0.90, 0.86, 1.0)),',
    '}',
    '',
    'def box(name, x, y, z, width, depth, height, mat_key, source=None, error_cm=None):',
    '    bpy.ops.mesh.primitive_cube_add(location=(x + width / 2, y + depth / 2, z + height / 2))',
    '    obj = bpy.context.active_object',
    '    obj.name = name',
    '    obj.dimensions = (width, depth, height)',
    '    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)',
    '    obj.data.materials.append(MATERIALS[mat_key])',
    '    if source is not None:',
    '        obj["sp7_source"] = source',
    '        obj["sp7_error_cm"] = error_cm',
    '    return obj',
    '',
    `ROOM_W, ROOM_D, ROOM_H = ${round(scene.room.width)}, ${round(scene.room.depth)}, ${round(scene.room.height)}`,
    'box("floor", 0, 0, -0.05, ROOM_W, ROOM_D, 0.05, "room")',
    'box("wall_south", 0, -0.05, 0, ROOM_W, 0.05, ROOM_H, "room")',
    'box("wall_north", 0, ROOM_D, 0, ROOM_W, 0.05, ROOM_H, "room")',
    'box("wall_west", -0.05, 0, 0, 0.05, ROOM_D, ROOM_H, "room")',
    'box("wall_east", ROOM_W, 0, 0, 0.05, ROOM_D, ROOM_H, "room")',
    '',
  ];
  for (const o of scene.objects) {
    lines.push(`box(${pyStr(o.name)}, ${round(o.x)}, ${round(o.y)}, ${round(o.z)}, `
      + `${round(o.width)}, ${round(o.depth)}, ${round(o.height)}, `
      + `${pyStr(o.source)}, source=${pyStr(o.source)}, error_cm=${o.errorCm})`
      + (o.note ? `  # ${o.note.replace(/\n/g, ' ')}` : ''));
  }
  lines.push(
    '',
    'bpy.ops.object.light_add(type="SUN", location=(ROOM_W / 2, ROOM_D / 2, ROOM_H + 2))',
    'bpy.ops.object.camera_add(location=(ROOM_W / 2, -max(ROOM_W, ROOM_D) * 1.1, ROOM_H * 1.2),',
    '                          rotation=(1.1, 0, 0))',
    'bpy.context.scene.camera = bpy.context.active_object',
    'print("SP-7: room rebuilt at real size.")',
    '',
  );
  return lines.join('\n');
}

/** Wavefront OBJ of every box, one named object per item. */
function objExport(input) {
  const scene = normalizeScene(input);
  const lines = [`# SP-7 export — ${scene.name} (metres, y up in OBJ convention: x east, y up, z south)`];
  let base = 1;
  const emitBox = (name, x, y, z, w, d, h) => {
    // Scene (x east, y north, z up) -> OBJ (x east, y up, z = -north).
    const corners = [
      [x, z, -y], [x + w, z, -y], [x + w, z, -(y + d)], [x, z, -(y + d)],
      [x, z + h, -y], [x + w, z + h, -y], [x + w, z + h, -(y + d)], [x, z + h, -(y + d)],
    ];
    lines.push(`o ${name.replace(/\s+/g, '_')}`);
    for (const c of corners) lines.push(`v ${c.map((v) => round(v, 4)).join(' ')}`);
    const faces = [[1, 2, 3, 4], [5, 8, 7, 6], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 8, 4], [4, 8, 5, 1]];
    for (const f of faces) lines.push(`f ${f.map((i) => base + i - 1).join(' ')}`);
    base += 8;
  };
  emitBox('floor', 0, 0, -0.05, scene.room.width, scene.room.depth, 0.05);
  for (const o of scene.objects) emitBox(o.name, o.x, o.y, o.z, o.width, o.depth, o.height);
  return `${lines.join('\n')}\n`;
}

/** Human-readable Markdown summary of validation + evidence. */
function markdownReport(input) {
  const validation = validateScene(input);
  const evidence = evidenceReport(input);
  const scene = validation.scene;
  const lines = [
    `# ${scene.name} — SP-7 report`,
    '',
    `Room: ${fmtM(scene.room.width)} × ${fmtM(scene.room.depth)} × ${fmtM(scene.room.height)} `
      + `(${evidence.room.floorArea} m² floor, ${evidence.room.volume} m³).`,
    `Confidence: **${evidence.confidenceScore}/100** — ${evidence.verdict}`,
    `Free floor: ${evidence.freeFloor} m² (${evidence.freeFloorPct}%).`,
    `Validation: ${validation.ok ? 'no errors' : `${validation.errors.length} error(s)`}, `
      + `${validation.warnings.length} warning(s), score ${validation.score}/100.`,
    '',
    '| Object | Size (m) | Source | ± cm |',
    '|---|---|---|---|',
  ];
  for (const o of scene.objects) {
    lines.push(`| ${o.name} | ${round(o.width, 2)} × ${round(o.depth, 2)} × ${round(o.height, 2)} | ${o.source} | ${o.errorCm} |`);
  }
  if (validation.errors.length) {
    lines.push('', '## Errors', ...validation.errors.map((e) => `- ${e}`));
  }
  if (validation.warnings.length) {
    lines.push('', '## Warnings', ...validation.warnings.map((w) => `- ${w}`));
  }
  lines.push('', 'Sizes are bounding boxes. "Measured" means a tape or laser touched it; '
    + '"guessed" means nobody has checked — re-measure those before relying on them.', '');
  return lines.join('\n');
}

module.exports = {
  UNITS, SOURCES, DEFAULT_ERROR_CM, SOURCE_COLOUR,
  toMetres, fromMetres, normalizeScene, overlapVolume, validateScene,
  evidenceReport, scaleFromReference, fitThroughDoor, findSpot,
  floorPlanSvg, elevationSvg, blenderScript, objExport, markdownReport,
};
