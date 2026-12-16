# SP-7

**Rebuild a room at real size — and know which numbers are guesses.**

Measure what you can, estimate what you must, guess the rest, and label
every object honestly: `measured`, `estimated` or `guessed`, each with an
error bar in centimetres. SP-7 validates the geometry, scores how much of
the room is fact, and exports a floor plan, a wall elevation, a Blender
script and an OBJ — with the guessed wardrobe still red in every one of
them, so nobody orders fitted furniture against a number nobody checked.

Zero dependencies. Node.js 18+. Everything runs locally; no data leaves
your machine.

## Quick start

```sh
git clone https://github.com/tunnabri-ops/SP-7.git
cd SP-7
npm test          # 24 tests
npm run demo      # evidence report + photo-scaling demo on the example room
npm start         # web studio at http://127.0.0.1:4187
```

Or use the CLI directly:

```sh
node src/cli.js validate examples/studio-flat.json
node src/cli.js report   examples/studio-flat.json --md
node src/cli.js plan     examples/studio-flat.json --out floor-plan.svg
node src/cli.js elevation examples/studio-flat.json north --out north.svg
node src/cli.js blender  examples/studio-flat.json --out room.py
node src/cli.js obj      examples/studio-flat.json --out room.obj
node src/cli.js scale    examples/photo-measurements.json
```

## The scene format

A room is one JSON file. Coordinates: `x` east, `y` north, `z` up, all
from the room's south-west floor corner. An object's `x/y/z` is its
minimum corner. Units can be `m`, `cm`, `mm`, `ft` or `in` — everything
is normalised to metres internally.

```json
{
  "name": "Studio flat, main room",
  "unit": "m",
  "room": { "width": 4.2, "depth": 3.6, "height": 2.6 },
  "openings": [
    { "name": "door", "wall": "south", "offset": 0.3, "width": 0.82, "height": 2.04, "source": "measured" }
  ],
  "objects": [
    { "name": "bed", "x": 0.05, "y": 1.55, "z": 0, "width": 1.4, "depth": 2.0, "height": 0.55,
      "source": "measured", "errorCm": 1 },
    { "name": "sofa", "x": 1.9, "y": 0.1, "z": 0, "width": 1.8, "depth": 0.85, "height": 0.8,
      "source": "guessed", "errorCm": 15, "note": "Listing photo only. Measure before delivery." }
  ]
}
```

`source` defaults to `estimated`; `errorCm` defaults to 1 / 5 / 15 cm for
measured / estimated / guessed. A full worked example is in
[`examples/studio-flat.json`](examples/studio-flat.json).

## What it checks

- **Validation** — objects sticking out of the room, solid objects
  overlapping, openings that do not fit their wall, items floating with
  nothing under them, and confidence labels that contradict their error
  bars (a "measured" sofa at ±25 cm, a "guessed" one at ±1 cm).
- **Evidence report** — counts, footprint and volume by source, free
  floor area, a 0–100 confidence score weighted by footprint (a guessed
  wardrobe counts for more than a guessed mug), and the single worst
  uncertainty in the room.
- **Photo scaling** — give one known length in a photo (a door, a floor
  tile) and pixel measurements of other edges; get real sizes with error
  propagated in quadrature, each labelled by how tight it came out.
- **Door fit** — every orientation of a boxed item against a doorway,
  with handling clearance, and which dimension should point through.
- **Find a spot** — free floor positions for a new item, both rotations,
  wall-hugging spots first, never overlapping what is already there.

## Exports

| Export | What you get |
|---|---|
| Floor plan SVG | Top view, 0.5 m grid, dimension labels, openings, north arrow, confidence colours + legend |
| Elevation SVG | Any wall, openings drawn, objects shaded by distance from that wall |
| Blender `.py` | Run it in Blender's scripting workspace: room + labelled boxes at real size, `sp7_source` and `sp7_error_cm` custom properties, sun + camera |
| OBJ | One named object per item plus the floor, metres |
| Markdown report | Validation + evidence summary you can paste anywhere |

## Web studio

`npm start` serves a local studio (127.0.0.1 only): edit the scene JSON,
see the plan and elevation, the confidence score, findings and the
evidence table, and download any export.

## MCP server for AI agents

```sh
node src/cli.js mcp
```

Six tools over stdio JSON-RPC: `validate_scene`, `evidence_report`,
`scale_from_reference`, `fit_through_door`, `find_spot`, `export_scene`.
An agent measuring a room from photos can record what it measured and
what it guessed, and the labels survive into Blender. See
[`SKILL.md`](SKILL.md).

## Honest limits

- Everything is an **axis-aligned box**. Angled, curved or L-shaped
  furniture is its bounding box. That is the right fidelity for a tape
  measure and a first blockout, and the wrong one for a product render.
- **Photo scaling assumes** the measured edge is roughly parallel to the
  reference at a similar depth. Perspective makes nearer things look
  bigger; anything at a very different depth needs its own reference.
  The tool says this in every result instead of hiding it.
- Door fit checks **straight orientations only**. Tilting a sofa through
  a hallway might work; SP-7 will not promise it.
- The Blender script builds a **blockout**, not a furnished scene: plain
  coloured boxes, no materials, no lighting design. It is a measuring
  tool that happens to open in Blender.
- SP-7 does not estimate sizes from images by itself. You (or your agent)
  supply the measurements; it keeps them honest.

## Why

Inspired by [TiElixir/blender-anything](https://github.com/TiElixir/blender-anything),
an agent skill that rebuilds a filmed place in Blender at real size and
labels what it measured versus guessed. SP-7 takes that
measure-first, label-your-guesses idea and makes it a small standalone
toolkit with no camera tracking and no model downloads: JSON in,
checked geometry and honest exports out.

## Licence

MIT — see [LICENSE](LICENSE).
