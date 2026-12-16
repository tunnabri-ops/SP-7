'use strict';
/**
 * SP-7 MCP stdio server (JSON-RPC 2.0, newline-delimited).
 * Lets a coding agent measure a room honestly: validate a scene, read
 * its evidence report, scale photo measurements, and export a Blender
 * blockout — with guessed sizes labelled as guesses throughout.
 */
const sp7 = require('./sp7');

const TOOLS = [
  {
    name: 'validate_scene',
    description: 'Validate a room scene JSON: objects outside the room, overlaps, floating items, openings that do not fit, and confidence labels that do not match their error bars. Returns ok, score 0-100, errors and warnings.',
    inputSchema: { type: 'object', properties: { scene: { type: 'object' } }, required: ['scene'] },
    run: (args) => {
      const r = sp7.validateScene(args.scene || {});
      return { ok: r.ok, score: r.score, errors: r.errors, warnings: r.warnings };
    },
  },
  {
    name: 'evidence_report',
    description: 'How much of a room is measured fact vs guess: counts and footprint by source (measured/estimated/guessed), free floor, confidence score 0-100 and the single worst uncertainty.',
    inputSchema: { type: 'object', properties: { scene: { type: 'object' } }, required: ['scene'] },
    run: (args) => sp7.evidenceReport(args.scene || {}),
  },
  {
    name: 'scale_from_reference',
    description: 'Convert pixel measurements from a photo to real sizes using one known reference length in the same shot, with error propagated in quadrature and each result labelled measured/estimated/guessed.',
    inputSchema: {
      type: 'object',
      properties: {
        referencePx: { type: 'number' }, referenceReal: { type: 'number' },
        unit: { type: 'string' }, measurements: { type: 'array', items: { type: 'object' } },
      },
      required: ['referencePx', 'referenceReal', 'measurements'],
    },
    run: (args) => sp7.scaleFromReference(args),
  },
  {
    name: 'fit_through_door',
    description: 'Check every orientation of a boxed item against a doorway, with handling clearance. Returns whether it fits and which dimension should point through the door.',
    inputSchema: {
      type: 'object',
      properties: { item: { type: 'object' }, door: { type: 'object' }, clearanceCm: { type: 'number' } },
      required: ['item', 'door'],
    },
    run: (args) => sp7.fitThroughDoor(args.item || {}, args.door || {}, args.clearanceCm),
  },
  {
    name: 'find_spot',
    description: 'Find free floor spots in a room scene where a new item fits without overlapping anything, both rotations, wall-hugging spots first.',
    inputSchema: {
      type: 'object',
      properties: { scene: { type: 'object' }, item: { type: 'object' } },
      required: ['scene', 'item'],
    },
    run: (args) => sp7.findSpot(args.scene || {}, args.item || {}),
  },
  {
    name: 'export_scene',
    description: 'Export a room scene as a floor-plan SVG, wall elevation SVG, Blender Python script, Wavefront OBJ, or Markdown report. Blender objects carry sp7_source and sp7_error_cm custom properties.',
    inputSchema: {
      type: 'object',
      properties: {
        scene: { type: 'object' },
        format: { type: 'string', enum: ['plan', 'elevation', 'blender', 'obj', 'report'] },
        wall: { type: 'string', enum: ['north', 'south', 'east', 'west'] },
      },
      required: ['scene', 'format'],
    },
    run: (args) => {
      const scene = args.scene || {};
      const formats = {
        plan: () => sp7.floorPlanSvg(scene),
        elevation: () => sp7.elevationSvg(scene, args.wall || 'south'),
        blender: () => sp7.blenderScript(scene),
        obj: () => sp7.objExport(scene),
        report: () => sp7.markdownReport(scene),
      };
      if (!formats[args.format]) throw new Error('Format must be plan, elevation, blender, obj or report.');
      return { format: args.format, text: formats[args.format]() };
    },
  },
];

function handle(message) {
  const { id, method, params } = message;
  const reply = (result) => ({ jsonrpc: '2.0', id, result });
  const fail = (code, text) => ({ jsonrpc: '2.0', id, error: { code, message: text } });
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: params && params.protocolVersion ? params.protocolVersion : '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'sp-7', version: '1.0.0' },
      });
    case 'notifications/initialized':
      return null;
    case 'ping':
      return reply({});
    case 'tools/list':
      return reply({ tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === (params && params.name));
      if (!tool) return fail(-32602, `Unknown tool: ${params && params.name}`);
      try {
        const result = tool.run((params && params.arguments) || {});
        return reply({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
      } catch (error) {
        return reply({ content: [{ type: 'text', text: `Error: ${error.message}` }], isError: true });
      }
    }
    default:
      return id === undefined ? null : fail(-32601, `Method not found: ${method}`);
  }
}

function run() {
  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      const response = handle(message);
      if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  });
}

module.exports = { run, handle, TOOLS };
