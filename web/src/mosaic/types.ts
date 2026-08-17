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

/** Every tile is rendered at this fixed pixel size before placement — see colorAdapt.ts. */
export const TILE_RENDER_SIZE = 48;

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

export type MosaicPhase = 'tiles' | 'analyze' | 'match' | 'colorize';

export type MosaicProgress = {
  phase: MosaicPhase;
  /** 0–1 within the phase. */
  value: number;
};

/**
 * The finished, ready-to-draw mosaic: one recoloured image per cell, already
 * baked to TILE_RENDER_SIZE and already hue/saturation-matched to that cell's
 * true colour (see colorAdapt.ts). Deliberately resolution-*independent* at
 * the placement stage — nothing here is pixels-per-cell, so the same plan
 * drives the display canvas, the export canvas and the GIF canvas at their
 * own cell sizes — but each image's own internal size is fixed at
 * TILE_RENDER_SIZE, since the recolour step has to render at *some* size.
 */
export type MosaicPlan = {
  grid: number;
  /** length grid*grid, row-major — cellImages[y*grid+x] is cell (x,y)'s finished tile. */
  cellImages: CanvasImageSource[];
  /** Square-cropped source, kept for potential re-use (e.g. a "before" thumbnail). */
  croppedSource: CanvasImageSource;
};

export function isLowEndDevice(): boolean {
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined;
  return typeof cores === 'number' && cores > 0 && cores <= 4;
}
