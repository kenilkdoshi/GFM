import { recolorTile } from './colorAdapt';
import { createMatcherRuntime } from './matcherRuntime';
import type { MatchPayload, MatchResult } from './matcherTypes';
import { yieldToUI } from './sampling';
import { readTileLab, writeTileLab } from './tileCache';
import { loadTilePack } from './tilePack';
import {
  CancelledError,
  TILE_RENDER_SIZE,
  TILE_SAMPLE_SIZE,
  type CancelToken,
  type CapturedPhoto,
  type MosaicPlan,
  type MosaicProgress,
} from './types';

/**
 * Colour-matching pipeline for the booth app: Canvas2D for decode/crop/
 * compositing, a Web Worker (with a main-thread fallback) for the CIELAB
 * matching — the same split used by the standalone app's web engine, minus
 * the configurable grid/blend settings this kiosk doesn't expose.
 *
 * Tiles come from the curated pack in public/tiles/pack/ (see tilePack.ts).
 * After matching, every cell's tile is individually recoloured toward that
 * cell's true colour (see colorAdapt.ts) rather than composited as-is —
 * that per-tile step, not the tile source, is what actually fixes fine
 * detail (eyes, small high-contrast features) reading clearly.
 *
 * (`natureAtlas.ts` and `proceduralTiles.ts` are older, unused tile sources
 * left in place in case they're wanted again.)
 */

function assertLive(token: CancelToken) {
  if (token.cancelled) throw new CancelledError();
}

async function loadBitmap(uri: string): Promise<ImageBitmap> {
  const response = await fetch(uri);
  const blob = await response.blob();
  return createImageBitmap(blob);
}

/** Centre-crops to a square so a portrait phone photo grids cleanly. */
function cropToSquare(bitmap: ImageBitmap): HTMLCanvasElement {
  const size = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - size) / 2;
  const sy = (bitmap.height - size) / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bitmap, sx, sy, size, size, 0, 0, size, size);
  return canvas;
}

// ---------------------------------------------------------------------------
// Matching (worker with a main-thread fallback)
// ---------------------------------------------------------------------------

let workerUrl: string | null = null;

function getWorkerUrl(): string | null {
  if (workerUrl) return workerUrl;
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined') return null;
  try {
    const src = `(${createMatcherRuntime.toString()})().install();`;
    workerUrl = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    return workerUrl;
  } catch {
    return null;
  }
}

function matchInWorker(
  payload: MatchPayload,
  token: CancelToken,
  onProgress: (v: number) => void
): Promise<MatchResult> | null {
  const url = getWorkerUrl();
  if (!url) return null;
  let worker: Worker;
  try {
    worker = new Worker(url);
  } catch {
    return null;
  }
  return new Promise<MatchResult>((resolve, reject) => {
    const cancelPoll = setInterval(() => {
      if (token.cancelled) {
        cleanup();
        reject(new CancelledError());
      }
    }, 120);
    function cleanup() {
      clearInterval(cancelPoll);
      worker.terminate();
    }
    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data;
      if (msg.type === 'progress') onProgress(msg.value);
      else if (msg.type === 'done') {
        cleanup();
        resolve({ assignment: msg.assignment, tileLab: msg.tileLab });
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.message));
      }
    };
    worker.onerror = (e) => {
      cleanup();
      reject(new Error(e.message || 'Mosaic worker failed'));
    };
    worker.postMessage({ type: 'match', payload });
  });
}

async function matchOnMainThread(
  payload: MatchPayload,
  token: CancelToken,
  onProgress: (v: number) => void
): Promise<MatchResult> {
  const runtime = createMatcherRuntime();
  const job = runtime.begin(payload);
  while (!runtime.step(job, 4)) {
    assertLive(token);
    onProgress(job.rowsDone / job.totalRows);
    await yieldToUI();
  }
  return { assignment: job.assignment, tileLab: job.tileLab };
}

/**
 * Fixed matcher tuning (no configure screen here to expose it). Grid is
 * always far larger than the tile pack, so this leans toward the standalone
 * app's "reduce repetition" preset rather than "allow".
 */
function matchPenalties() {
  return { candidates: 16, maxReuse: 0, reusePenalty: 12, neighborRadius: 1, neighborPenalty: 350 };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export async function computeMosaicPlan(
  photo: CapturedPhoto,
  grid: number,
  token: CancelToken,
  onProgress: (p: MosaicProgress) => void
): Promise<MosaicPlan> {
  const bitmap = await loadBitmap(photo.uri);
  assertLive(token);
  const croppedSource = cropToSquare(bitmap);

  onProgress({ phase: 'tiles', value: 0 });
  const pool = await loadTilePack(TILE_RENDER_SIZE, token, (v) => onProgress({ phase: 'tiles', value: v }));
  assertLive(token);

  onProgress({ phase: 'analyze', value: 0.2 });
  const small = document.createElement('canvas');
  small.width = grid;
  small.height = grid;
  const sctx = small.getContext('2d', { willReadFrequently: true })!;
  sctx.drawImage(croppedSource, 0, 0, grid, grid);
  const targets = new Uint8Array(sctx.getImageData(0, 0, grid, grid).data.buffer.slice(0));

  const tileCount = pool.images.length;
  const cachedLab = await readTileLab(pool.id, tileCount);
  const penalties = matchPenalties();
  const payload: MatchPayload = {
    gridW: grid,
    gridH: grid,
    targets,
    tileCount,
    sampleSize: TILE_SAMPLE_SIZE,
    samples: cachedLab ? undefined : pool.samples,
    tileLab: cachedLab ?? undefined,
    ...penalties,
  };

  onProgress({ phase: 'match', value: 0 });
  const reportMatch = (v: number) => onProgress({ phase: 'match', value: v });
  let result: MatchResult;
  const workerRun = matchInWorker(payload, token, reportMatch);
  if (workerRun) {
    try {
      result = await workerRun;
    } catch (err) {
      if (err instanceof CancelledError) throw err;
      result = await matchOnMainThread(payload, token, reportMatch);
    }
  } else {
    result = await matchOnMainThread(payload, token, reportMatch);
  }
  assertLive(token);

  if (!cachedLab) void writeTileLab(pool.id, tileCount, result.tileLab);

  // Recolour: every cell gets its own tile image, hue/saturation-matched to
  // that cell's true colour (targets), with the tile's own lightness kept
  // for texture. This — not the tile source — is what makes small features
  // (eyes, mouth) read clearly instead of washing out to the nearest tile's
  // approximate shade.
  onProgress({ phase: 'colorize', value: 0 });
  const cells = grid * grid;
  const cellImages: CanvasImageSource[] = new Array(cells);
  for (let cell = 0; cell < cells; cell++) {
    assertLive(token);
    const tile = pool.images[result.assignment[cell]];
    const t = cell * 4;
    cellImages[cell] = recolorTile(tile, TILE_RENDER_SIZE, targets[t], targets[t + 1], targets[t + 2]);
    if (cell % 48 === 0) {
      onProgress({ phase: 'colorize', value: cell / cells });
      await yieldToUI();
    }
  }

  return { grid, cellImages, croppedSource };
}

/** Draws every cell of the plan at rest — used for the JPEG export and as the base for GIF/video final-frame holds. */
export function renderMosaicStatic(ctx: CanvasRenderingContext2D, plan: MosaicPlan, cellPx: number): void {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  for (let y = 0; y < plan.grid; y++) {
    for (let x = 0; x < plan.grid; x++) {
      const tile = plan.cellImages[y * plan.grid + x];
      if (tile) ctx.drawImage(tile, x * cellPx, y * cellPx, cellPx, cellPx);
    }
  }
}
