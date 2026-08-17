/**
 * Grid/resolution constants for the booth app. Unlike the standalone app this
 * was forked from, there is no configure screen — the grid is fixed by the
 * RESOLUTION POLICY, not chosen by the visitor.
 *
 * EDGE CASES in the spec says a low-end device should "drop to 70 tiles
 * wide". That number is a holdover from an earlier draft where the baseline
 * was 90-wide (70 < 90 is a real drop); the baseline here is 60-wide, and 70
 * would be an *increase* in tile count on the weaker device. Treated as a
 * stale cross-reference and replaced with 40-wide, which is an actual drop
 * in per-frame draw calls.
 */
export const GRID = 60;
export const LOW_END_GRID = 40;
export const EXPORT_SIZE = 720;
export const GIF_SIZE = 480;
export const DISPLAY_MIN_PX = 1440;
export const DISPLAY_MAX_PX = 2160;
/** Each tile is analysed from a sampleSize x sampleSize downscale. */
export const TILE_SAMPLE_SIZE = 16;

/**
 * How strongly each tile is tinted toward its cell's true colour after
 * placement. A tile is a whole crop from elsewhere in the photo — its exact
 * shade is usually close to, but not identical to, the one pixel it was
 * chosen to match. That gap is invisible in smooth areas but reads as loss
 * of detail exactly where it matters most: eyes, pupils, eyebrows, any small
 * high-contrast feature that's only a cell or two wide. This blend pulls
 * every tile back toward the real per-cell colour without erasing the tile
 * texture entirely (which is what blend = 1 would do).
 */
export const BLEND_ALPHA = 0.45;

/**
 * The "display" render target's pixel size — what the BUILD screen's live
 * assembly and the RESULT screen's auto-zoom reveal both render at. Kept
 * separate from EXPORT_SIZE (720) deliberately: those two canvases are the
 * whole point of the two-render-target design (see RESOLUTION POLICY) — the
 * export file stays small on purpose, but nothing the visitor is actually
 * looking at on screen should be limited to that resolution.
 */
export function displayRenderSize(): number {
  const dpr = Math.min(3, (typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1);
  const cssSize = typeof window !== 'undefined' ? Math.min(window.innerWidth, window.innerHeight, EXPORT_SIZE) : EXPORT_SIZE;
  return Math.max(DISPLAY_MIN_PX, Math.min(DISPLAY_MAX_PX, Math.round(cssSize * dpr)));
}

export type CapturedPhoto = {
  uri: string;
  width: number;
  height: number;
};

/** Cooperative cancellation: the engine checks this between chunks. */
export type CancelToken = { cancelled: boolean };

export class CancelledError extends Error {
  constructor() {
    super('Mosaic generation cancelled');
    this.name = 'CancelledError';
  }
}

export type MosaicPhase = 'tiles' | 'analyze' | 'match';

export type MosaicProgress = {
  phase: MosaicPhase;
  /** 0–1 within the phase. */
  value: number;
};

/**
 * The result of colour-matching: an assignment of a tile index to every grid
 * cell, plus the tile images themselves. This is deliberately resolution-free
 * — nothing here is pixels-per-cell, so the same plan drives the display
 * canvas, the export canvas and the GIF canvas at their own cell sizes.
 */
export type MosaicPlan = {
  grid: number;
  assignment: Int32Array;
  tileImages: CanvasImageSource[];
  /** Square-cropped source, kept for potential re-use (e.g. a "before" thumbnail). */
  croppedSource: CanvasImageSource;
  /** grid x grid, one pixel per cell: the true average colour each cell was matched against. Drives BLEND_ALPHA. */
  targetColors: CanvasImageSource;
};

export function isLowEndDevice(): boolean {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined;
  return typeof cores === 'number' && cores > 0 && cores <= 4;
}
