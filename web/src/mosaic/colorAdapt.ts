/**
 * Per-tile colour adaptation: recolours a tile image toward the exact colour
 * of the cell it's being placed into.
 *
 * A tile chosen by nearest-Lab-neighbour is close to its cell's colour, not
 * identical to it — close enough for smooth areas, not close enough for a
 * small high-contrast feature like an eye or a mouth, which is where that
 * gap actually shows up as lost detail.
 *
 * Hue and saturation are a straight per-pixel swap to the target's. Lightness
 * is the part that actually needs care: naively blending each pixel's own
 * lightness a fraction of the way toward the target's biases the result
 * toward whatever the *tile* happened to look like, not the target — a tile
 * that's merely close in Lab space can still end up visibly lighter than a
 * near-black target like a pupil, which is exactly the "eyes aren't clear"
 * failure mode. The fix is mean-recentring: shift the tile's lightness so
 * its *average* lands exactly on the target (removing the bias completely,
 * regardless of how close the matched tile's own average was), while
 * preserving each pixel's deviation from that average — so real photographic
 * texture survives, it's just correctly centred instead of systematically
 * off.
 */

const CONTRAST = 0.85; // how much of the tile's own lightness *variation* survives re-centring

function rgbToHsl(r: number, g: number, b: number): [h: number, s: number, l: number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hue2rgb(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [r: number, g: number, b: number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

/** Renders `source` at `size`x`size`, hue/saturation-matched and lightness-recentred to the target colour. */
export function recolorTile(
  source: CanvasImageSource,
  size: number,
  targetR: number,
  targetG: number,
  targetB: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, size, size);

  const [targetH, targetS, targetL] = rgbToHsl(targetR, targetG, targetB);
  const img = ctx.getImageData(0, 0, size, size);
  const data = img.data;
  const pixelCount = data.length / 4;

  // Pass 1: the tile's own mean lightness — what we need to cancel out.
  const ls = new Float32Array(pixelCount);
  let sumL = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const [, , l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    ls[p] = l;
    sumL += l;
  }
  const meanL = sumL / pixelCount;

  // Pass 2: recentre every pixel's lightness on the target, keeping its
  // deviation from the tile's own mean (scaled by CONTRAST) as texture.
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    const newL = Math.min(1, Math.max(0, targetL + (ls[p] - meanL) * CONTRAST));
    const [r, g, b] = hslToRgb(targetH, targetS, newL);
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
