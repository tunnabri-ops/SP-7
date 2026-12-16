#!/usr/bin/env node
'use strict';
/** SP-7 command line. Run `sp7 help` for the command list. */
const fs = require('node:fs');
const path = require('node:path');
const sp7 = require('./sp7');

const EXAMPLE = path.join(__dirname, '..', 'examples', 'studio-flat.json');
const PHOTO_EXAMPLE = path.join(__dirname, '..', 'examples', 'photo-measurements.json');

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot read JSON from ${file}: ${error.message}`);
  }
}
function flag(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}
function emit(text, args) {
  const out = flag(args, '--out');
  if (out) {
    fs.writeFileSync(out, text);
    console.log(`Wrote ${out}`);
  } else {
    process.stdout.write(text.endsWith('\n') ? text : `${text}\n`);
  }
}
function printJson(value, args) { emit(JSON.stringify(value, null, 2), args); }

const HELP = `SP-7 — rebuild a room at real size, with every number labelled
measured, estimated or guessed.

Usage:
  sp7 demo                          Report on the bundled example room
  sp7 validate <scene.json>         Check overlaps, bounds, floating items
  sp7 report <scene.json> [--md]    Evidence report (JSON, or Markdown)
  sp7 plan <scene.json> [--out f]   Floor-plan SVG
  sp7 elevation <scene.json> [wall] Wall elevation SVG (north/south/east/west)
  sp7 blender <scene.json> [--out f] Blender Python script, real-size boxes
  sp7 obj <scene.json> [--out f]    Wavefront OBJ export
  sp7 scale <photo.json>            Pixel measurements -> real sizes + error
  sp7 fit <item.json>               Will it fit through the door?
                                    item.json: {"item":{...},"door":{...}}
  sp7 spot <scene.json> <item.json> Find free floor spots for a new item
  sp7 serve [port]                  Local web studio (127.0.0.1, default 4187)
  sp7 mcp                           MCP stdio server for AI agents
  sp7 help                          This text
`;

async function main(argv) {
  const [command, ...args] = argv;
  switch (command) {
    case undefined:
    case 'help':
    case '--help':
      process.stdout.write(HELP);
      return;
    case 'demo': {
      const scene = readJson(EXAMPLE);
      process.stdout.write(sp7.markdownReport(scene));
      const scale = sp7.scaleFromReference(readJson(PHOTO_EXAMPLE));
      console.log('Photo scaling demo (reference: a 2.04 m door):');
      for (const r of scale.results) {
        console.log(`  ${r.name}: ${r.sizeM} m ±${r.errorCm} cm (${r.source})`);
      }
      return;
    }
    case 'validate': {
      const result = sp7.validateScene(readJson(args[0]));
      printJson({ ok: result.ok, score: result.score, errors: result.errors, warnings: result.warnings }, args);
      if (!result.ok) process.exitCode = 1;
      return;
    }
    case 'report': {
      const scene = readJson(args[0]);
      if (args.includes('--md')) emit(sp7.markdownReport(scene), args);
      else printJson(sp7.evidenceReport(scene), args);
      return;
    }
    case 'plan':
      emit(sp7.floorPlanSvg(readJson(args[0])), args);
      return;
    case 'elevation': {
      const wall = args.find((a) => ['north', 'south', 'east', 'west'].includes(a)) || 'south';
      emit(sp7.elevationSvg(readJson(args[0]), wall), args);
      return;
    }
    case 'blender':
      emit(sp7.blenderScript(readJson(args[0])), args);
      return;
    case 'obj':
      emit(sp7.objExport(readJson(args[0])), args);
      return;
    case 'scale':
      printJson(sp7.scaleFromReference(readJson(args[0])), args);
      return;
    case 'fit': {
      const input = readJson(args[0]);
      printJson(sp7.fitThroughDoor(input.item || {}, input.door || {}, input.clearanceCm), args);
      return;
    }
    case 'spot': {
      const scene = readJson(args[0]);
      const item = readJson(args[1]);
      printJson(sp7.findSpot(scene, item.item || item), args);
      return;
    }
    case 'serve': {
      const { startServer } = require('./server');
      const port = Number(args[0]) || 4187;
      await startServer(port);
      console.log(`SP-7 studio at http://127.0.0.1:${port} (Ctrl+C to stop)`);
      return;
    }
    case 'mcp':
      require('./mcp').run();
      return;
    default:
      console.error(`Unknown command: ${command}\n`);
      process.stdout.write(HELP);
      process.exitCode = 1;
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { main };
