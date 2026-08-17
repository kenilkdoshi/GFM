/**
 * The bundled tile set.
 *
 * Instead of shipping ~300 binary images, the default set is generated as raw
 * RGBA pixel buffers. Three reasons this is the better default:
 *
 *   1. Platform-independent — a Uint8Array becomes an ImageBitmap on web and a
 *      Skia image on native, so one generator feeds both engines.
 *   2. No decode cost, no asset bundle, no 300-entry require() manifest.
 *   3. Even coverage of colour space. A scraped photo set clusters around
 *      muddy mid-tones; here hue, lightness and saturation are walked on a
 *      lattice so every cell colour has a close match, which is what actually
 *      makes a mosaic read cleanly.
 *
 * Swapping in real photography is a tile-source change, not an engine change —
 * see `pickTileImages` for the user-supplied path.
 */

export type TileBuffer = {
  id: string;
  width: number;
  height: number;
  /** RGBA, width * height * 4 bytes. */
  pixels: Uint8Array;
};

export const BUNDLED_TILE_COUNT = 300;
export const BUNDLED_TILE_SIZE = 64;
/** Bump when the generator changes so cached Lab averages are invalidated. */
export const BUNDLED_TILE_VERSION = 1;

export const BUNDLED_TILE_SOURCE_ID = `bundled-v${BUNDLED_TILE_VERSION}-${BUNDLED_TILE_COUNT}-${BUNDLED_TILE_SIZE}`;

/** Deterministic PRNG — the same tile set on every device and every run. */
function makeRandom(seed: number) {
  let s = seed >>> 0 || 1;
  return function next(): number {
    // xorshift32
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hh = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

/** Smooth value noise, good enough for a 64px texture. */
function makeNoise(rand: () => number, gridSize: number) {
  const g = new Float32Array((gridSize + 1) * (gridSize + 1));
  for (let i = 0; i < g.length; i++) g[i] = rand();
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return function sample(u: number, v: number): number {
    const fx = u * gridSize;
    const fy = v * gridSize;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const tx = smooth(fx - x0);
    const ty = smooth(fy - y0);
    const i = (yy: number, xx: number) =>
      g[Math.min(gridSize, yy) * (gridSize + 1) + Math.min(gridSize, xx)];
    const a = i(y0, x0) * (1 - tx) + i(y0, x0 + 1) * tx;
    const b = i(y0 + 1, x0) * (1 - tx) + i(y0 + 1, x0 + 1) * tx;
    return a * (1 - ty) + b * ty;
  };
}

type PatternFn = (u: number, v: number, rand: () => number) => number;

/**
 * Each pattern returns a 0–1 mix between the tile's two colours. Patterns are
 * built per tile (some close over their own noise field), so a tile's texture
 * is stable but the set stays varied.
 */
function buildPattern(kind: number, rand: () => number): PatternFn {
  switch (kind) {
    case 0: {
      // Soft value noise.
      const noise = makeNoise(rand, 4);
      return (u, v) => noise(u, v);
    }
    case 1: {
      // Vertical/horizontal stripes.
      const bands = 3 + Math.floor(rand() * 6);
      const horizontal = rand() < 0.5;
      return (u, v) => (Math.sin((horizontal ? v : u) * bands * Math.PI * 2) + 1) / 2;
    }
    case 2: {
      // Checkerboard.
      const n = 2 + Math.floor(rand() * 4);
      return (u, v) => ((Math.floor(u * n) + Math.floor(v * n)) % 2 === 0 ? 0.15 : 0.85);
    }
    case 3: {
      // Radial gradient, off-centre.
      const cx = 0.3 + rand() * 0.4;
      const cy = 0.3 + rand() * 0.4;
      return (u, v) => {
        const d = Math.sqrt((u - cx) * (u - cx) + (v - cy) * (v - cy));
        return Math.min(1, d * 1.7);
      };
    }
    case 4: {
      // Linear gradient at an arbitrary angle.
      const angle = rand() * Math.PI;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      return (u, v) => ((u - 0.5) * ca + (v - 0.5) * sa + 0.75) / 1.5;
    }
    case 5: {
      // Dot grid.
      const n = 3 + Math.floor(rand() * 4);
      const r = 0.18 + rand() * 0.18;
      return (u, v) => {
        const fu = (u * n) % 1;
        const fv = (v * n) % 1;
        const d = Math.sqrt((fu - 0.5) * (fu - 0.5) + (fv - 0.5) * (fv - 0.5));
        return d < r ? 0.1 : 0.9;
      };
    }
    case 6: {
      // Diagonal weave.
      const n = 4 + Math.floor(rand() * 6);
      return (u, v) => (Math.sin((u + v) * n * Math.PI) + 1) / 2;
    }
    default: {
      // Concentric rings.
      const n = 3 + Math.floor(rand() * 5);
      return (u, v) => {
        const d = Math.sqrt((u - 0.5) * (u - 0.5) + (v - 0.5) * (v - 0.5));
        return (Math.sin(d * n * Math.PI * 2) + 1) / 2;
      };
    }
  }
}

/**
 * Walks hue by the golden angle (so any prefix of the set is still evenly
 * spread), lightness across five tiers, and saturation across four — with
 * every 11th tile pulled toward neutral so greys and skin tones have honest
 * matches instead of the nearest colourful tile.
 */
function tileColors(i: number, rand: () => number) {
  const hue = (i * 137.508) % 360;
  const lightTier = i % 5;
  const lightness = [0.16, 0.32, 0.5, 0.67, 0.84][lightTier];
  const satTier = Math.floor(i / 5) % 4;
  let saturation = 0.14 + (satTier / 3) * 0.76;
  if (i % 11 === 0) saturation *= 0.12; // near-neutral anchors

  // The second colour is a nearby variation so tiles read as textures rather
  // than as high-contrast graphics, which would fight the target colour.
  const hue2 = hue + (rand() - 0.5) * 46;
  const light2 = Math.max(0.05, Math.min(0.95, lightness + (rand() - 0.5) * 0.34));
  const sat2 = Math.max(0, Math.min(1, saturation + (rand() - 0.5) * 0.24));

  return {
    a: hslToRgb(hue, saturation, lightness),
    b: hslToRgb(hue2, sat2, light2),
  };
}

function generateTile(index: number, size: number): TileBuffer {
  const rand = makeRandom(index * 2654435761 + 12345);
  const { a, b } = tileColors(index, rand);
  const pattern = buildPattern(index % 8, rand);
  const grain = 0.04 + rand() * 0.05;

  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      let t = pattern(u, v, rand);
      // A touch of per-pixel grain keeps large flat tiles from banding when
      // they're blown up at high zoom. Math.abs matters: the XOR coerces to a
      // signed int32, and a negative remainder here would bias every tile dark.
      const hash = Math.abs(((x * 73856093) ^ (y * 19349663) ^ index) % 1000);
      t += (hash / 1000) * grain - grain / 2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;

      const o = (y * size + x) * 4;
      pixels[o] = Math.round(a[0] + (b[0] - a[0]) * t);
      pixels[o + 1] = Math.round(a[1] + (b[1] - a[1]) * t);
      pixels[o + 2] = Math.round(a[2] + (b[2] - a[2]) * t);
      pixels[o + 3] = 255;
    }
  }

  return { id: `bundled-${index}`, width: size, height: size, pixels };
}

let cached: TileBuffer[] | null = null;

/** Generates (once per session) the bundled tile buffers. */
export function getBundledTiles(
  count = BUNDLED_TILE_COUNT,
  size = BUNDLED_TILE_SIZE
): TileBuffer[] {
  if (cached && cached.length === count && cached[0].width === size) return cached;
  const tiles: TileBuffer[] = [];
  for (let i = 0; i < count; i++) tiles.push(generateTile(i, size));
  cached = tiles;
  return tiles;
}
