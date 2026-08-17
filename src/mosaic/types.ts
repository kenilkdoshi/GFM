/** Types shared by the web (Canvas2D + Worker) and native (Skia) mosaic engines. */

export type CapturedPhoto = {
  uri: string;
  width: number;
  height: number;
};

/**
 * Where tiles come from. `id` doubles as the cache key for the tile set's
 * precomputed Lab averages, so it must change whenever the contents change.
 */
export type TileSource =
  | { kind: 'bundled'; id: string; count: number }
  | { kind: 'user'; id: string; uris: string[] };

/** How hard the matcher works to avoid using the same tile twice. */
export type RepetitionMode = 'allow' | 'reduce' | 'avoid';

export type MosaicSettings = {
  /** Tiles across the long-ish axis of the grid: 20–150. */
  gridWidth: number;
  /** 0–1. Alpha of the target cell colour composited over each tile. */
  blend: number;
  tileSource: TileSource;
  repetition: RepetitionMode;
  /** Long-edge cap for the rendered output, in pixels. Hard-capped at 4096. */
  maxOutput: number;
};

export type MosaicPhase = 'tiles' | 'analyze' | 'match' | 'render' | 'encode';

export type MosaicProgress = {
  phase: MosaicPhase;
  /** 0–1 within the phase. */
  value: number;
};

/** Cooperative cancellation: the engine checks this between chunks. */
export type CancelToken = { cancelled: boolean };

export type MosaicRequest = {
  source: CapturedPhoto;
  settings: MosaicSettings;
  onProgress: (p: MosaicProgress) => void;
  token: CancelToken;
};

export type MosaicOutput = {
  uri: string;
  width: number;
  height: number;
  gridWidth: number;
  gridHeight: number;
  cellCount: number;
  tileCount: number;
};

export class CancelledError extends Error {
  constructor() {
    super('Mosaic generation cancelled');
    this.name = 'CancelledError';
  }
}

export const MAX_OUTPUT_PX = 4096;
export const MIN_GRID = 20;
export const MAX_GRID = 150;
/** Each tile is analysed from a sampleSize x sampleSize downscale. */
export const TILE_SAMPLE_SIZE = 16;

export function clampGrid(n: number): number {
  return Math.max(MIN_GRID, Math.min(MAX_GRID, Math.round(n)));
}

/**
 * Grid dimensions that preserve the source aspect ratio, with `gridWidth`
 * describing the horizontal cell count.
 */
export function gridDimensions(source: { width: number; height: number }, gridWidth: number) {
  const w = clampGrid(gridWidth);
  const ratio = source.height / Math.max(1, source.width);
  const h = Math.max(1, Math.round(w * ratio));
  return { gridW: w, gridH: h };
}

/**
 * Largest whole-pixel cell size that keeps the long edge within `maxOutput`.
 * Returning integer cells keeps every tile pixel-aligned, which matters when
 * you zoom in far enough to see individual tiles.
 */
export function outputDimensions(gridW: number, gridH: number, maxOutput: number) {
  const cap = Math.min(MAX_OUTPUT_PX, Math.max(256, Math.floor(maxOutput)));
  const cell = Math.max(2, Math.floor(cap / Math.max(gridW, gridH)));
  return { cell, outW: cell * gridW, outH: cell * gridH };
}

/**
 * Maps the three-way repetition setting onto matcher penalties. Distances are
 * squared CIELAB deltas, so two clearly different colours sit in the hundreds
 * to low thousands — the penalties below are calibrated against that scale.
 */
export function repetitionPenalties(mode: RepetitionMode, cellCount: number, tileCount: number) {
  if (mode === 'allow') {
    return { candidates: 4, maxReuse: 0, reusePenalty: 0, neighborRadius: 0, neighborPenalty: 0 };
  }
  if (mode === 'reduce') {
    return { candidates: 16, maxReuse: 0, reusePenalty: 12, neighborRadius: 1, neighborPenalty: 350 };
  }
  // 'avoid': cap each tile at 1.5x its fair share of the grid, and push hard
  // against a repeat inside the 2-cell neighbourhood.
  const fairShare = Math.ceil(cellCount / Math.max(1, tileCount));
  return {
    candidates: 24,
    maxReuse: Math.max(2, Math.ceil(fairShare * 1.5)),
    reusePenalty: 40,
    neighborRadius: 2,
    neighborPenalty: 1200,
  };
}
