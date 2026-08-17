# Nature tile pack

Drop the real pack here as two files:

- `nature-atlas.jpg` — a single sprite sheet, tiles packed left-to-right,
  top-to-bottom in a fixed-width grid. No gaps, no padding between tiles.
- `nature-atlas.json` — the manifest describing how to cut it:

  ```json
  { "version": 1, "tileSize": 64, "columns": 20, "count": 300 }
  ```

  `count` may be less than `columns * rows` if the last row is partial.
  Bump `version` whenever the pack's contents change — it's baked into the
  cache key the app uses for the per-tile colour-average cache, so a stale
  cache never gets matched against new tiles.

Until these two files exist, `loadNatureAtlas()` (see
`src/mosaic/natureAtlas.ts`) 404s and the app falls back to a deterministic
procedural placeholder set, so the whole flow works end-to-end without them —
just not with real nature photography yet.

Coverage matters more than tile count for match quality: walk hue evenly,
include several lightness tiers per hue, and don't skip near-neutral/muddy
tones — those are what skin and shadow areas match against. 300–500 tiles at
64x64 is a reasonable target; see `src/mosaic/proceduralTiles.ts` for the
coverage strategy the placeholder set follows.
