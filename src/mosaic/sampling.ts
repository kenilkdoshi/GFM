/** Pixel helpers shared by both engines. */

/**
 * Box-filter downsample of an RGBA buffer to `target` x `target`.
 *
 * Used for tiles whose pixels we already hold in memory (the bundled set), so
 * analysis never needs a canvas or a GPU round-trip. A box filter is the right
 * choice here: we are computing an average colour, and a box filter *is* the
 * average, so nothing is biased the way a bilinear or Lanczos kernel would be.
 */
export function boxDownsample(
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  target: number
): Uint8Array {
  const out = new Uint8Array(target * target * 4);
  for (let ty = 0; ty < target; ty++) {
    const y0 = Math.floor((ty * height) / target);
    const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * height) / target));
    for (let tx = 0; tx < target; tx++) {
      const x0 = Math.floor((tx * width) / target);
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * width) / target));

      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const p = (y * width + x) * 4;
          r += pixels[p];
          g += pixels[p + 1];
          b += pixels[p + 2];
          a += pixels[p + 3];
          n++;
        }
      }
      const o = (ty * target + tx) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = a / n;
    }
  }
  return out;
}

/** Yields to the event loop so progress can paint and cancels can land. */
export function yieldToUI(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
