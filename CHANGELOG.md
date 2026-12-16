# Changelog

## 1.0.0 — 2026-12-17

First release.

- Scene JSON with per-object source labels (measured / estimated /
  guessed) and error bars, unit normalisation (m/cm/mm/ft/in).
- Validation: out-of-room, overlaps, floating items, openings that do
  not fit, label/error mismatches.
- Evidence report with footprint-weighted confidence score.
- Photo scaling from one known reference, error propagated in quadrature.
- Door-fit check across all orientations; free-floor spot finder.
- Exports: floor-plan SVG, wall elevation SVG, Blender Python script
  (with `sp7_source` / `sp7_error_cm` custom properties), OBJ, Markdown.
- Local web studio (127.0.0.1) and MCP stdio server with 6 tools.
- 24 automated tests, zero dependencies.
