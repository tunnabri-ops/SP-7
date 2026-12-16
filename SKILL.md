---
name: sp-7
description: Rebuild a room at real size from measurements with every object labelled measured, estimated or guessed. Use when a user wants a floor plan, a Blender blockout of a real space, furniture-fit checks (doorway, free floor spot), or sizes scaled from a photo using one known reference. Never present a guessed size as measured.
---

# SP-7 — room at real size, guesses labelled

## When to use

- The user measured (or photographed) a room and wants a floor plan,
  wall elevation, or a Blender/OBJ blockout at real size.
- "Will this sofa fit through the door / in that corner?"
- Scaling object sizes from a photo with one known reference length.

## How

Run the MCP server (`node src/cli.js mcp`) or the CLI from this repo.
Tools: `validate_scene`, `evidence_report`, `scale_from_reference`,
`fit_through_door`, `find_spot`, `export_scene`.

Scene JSON: room width/depth/height, openings per wall, and objects as
axis-aligned boxes (`x` east, `y` north, `z` up, minimum corner first).
Each object needs `source` (`measured` / `estimated` / `guessed`) and
ideally `errorCm`.

## Rules that matter

- **Label honestly.** A size from a listing photo is `guessed` even if it
  looks precise. Only a tape, laser, or a tight photo-scaling result
  earns `measured`.
- **Validate before exporting.** Fix overlaps and out-of-room objects;
  surface warnings (floating items, mismatched labels) to the user.
- **Report the confidence score** and name the worst uncertainty. If the
  room is mostly guesses, say so before the user buys anything fitted.
- **Photo scaling** only works for edges roughly parallel to the
  reference at a similar depth. Say that when you use it.
- Boxes are bounding boxes. Do not claim the blockout is a render.
