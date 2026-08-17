import { createMatcherRuntime } from './matcherRuntime';
import type { MatchPayload, MatchResult } from './matcherTypes';
import { yieldToUI } from './sampling';
import {
  BLEND_ALPHA,
  CancelledError,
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
 * Tiles are cut from the visitor's own photo rather than an external tile
 * pack — see `sampleTilesFromPhoto`. (`natureAtlas.ts` and
 * `proceduralTiles.ts` are unused now but left in place in case a curated
 * external pack comes back later.)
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
// Tile pack — cut from the visitor's own photo
// ---------------------------------------------------------------------------

type LoadedTiles = {
  images: CanvasImageSource[];
  samples: Uint8Array;
};

/**
 * Cuts a pool of small crops out of the same (square-cropped) photo the
 * visitor just took and uses those as the tile palette, instead of an
 * external tile pack. The pool is a coarser grid than the mosaic itself
 * (half the side count) so a cell's best colour match is very often a crop
 * from *nearby but not identical* source pixels — enough re-use for the
 * grid to read as reassembled rather than a simple 1:1 copy of itself, while
 * every tile is still a genuine piece of the visitor's own picture.
 *
 * No Lab cache here (unlike an external pack): every photo is different, so
 * a cached colour table keyed only by pool size would silently serve a
 * previous visitor's colours to a new photo.
 */
async function sampleTilesFromPhoto(
  croppedSource: HTMLCanvasElement,
  grid: number,
  token: CancelToken,
  onProgress: (v: number) => void
): Promise<LoadedTiles> {
  const poolSide = Math.max(16, Math.round(grid / 2));
  const patch = croppedSource.width / poolSide;
  const per = TILE_SAMPLE_SIZE * TILE_SAMPLE_SIZE * 4;
  const total = poolSide * poolSide;

  const images: CanvasImageSource[] = [];
  const samples = new Uint8Array(total * per);
  const scratch = document.createElement('canvas');
  scratch.width = TILE_SAMPLE_SIZE;
  scratch.height = TILE_SAMPLE_SIZE;
  const sctx = scratch.getContext('2d', { willReadFrequently: true })!;

  let i = 0;
  for (let py = 0; py < poolSide; py++) {
    for (let px = 0; px < poolSide; px++) {
      assertLive(token);
      const crop = await createImageBitmap(croppedSource, px * patch, py * patch, patch, patch);
      images.push(crop);
      sctx.clearRect(0, 0, TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE);
      sctx.drawImage(crop, 0, 0, TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE);
      const data = sctx.getImageData(0, 0, TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE).data;
      samples.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), i * per);
      i++;
      if (i % 32 === 0) {
        onProgress(i / total);
        await yieldToUI();
      }
    }
  }
  return { images, samples };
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
  const tiles = await sampleTilesFromPhoto(croppedSource, grid, token, (v) => onProgress({ phase: 'tiles', value: v }));
  assertLive(token);

  onProgress({ phase: 'analyze', value: 0.2 });
  const small = document.createElement('canvas');
  small.width = grid;
  small.height = grid;
  const sctx = small.getContext('2d', { willReadFrequently: true })!;
  sctx.drawImage(croppedSource, 0, 0, grid, grid);
  const targets = new Uint8Array(sctx.getImageData(0, 0, grid, grid).data.buffer.slice(0));

  const tileCount = tiles.images.length;
  const penalties = matchPenalties();
  const payload: MatchPayload = {
    gridW: grid,
    gridH: grid,
    targets,
    tileCount,
    sampleSize: TILE_SAMPLE_SIZE,
    samples: tiles.samples,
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

  return { grid, assignment: result.assignment, tileImages: tiles.images, croppedSource, targetColors: small };
}

/**
 * Tints the whole canvas toward each cell's true colour in one draw call — a
 * nearest-neighbour upscale of the grid x grid target-colour image at
 * BLEND_ALPHA is mathematically the same as tinting every tile individually,
 * without one draw call per tile. Only correct for a canvas that's *already
 * fully drawn* (every cell in its final position) — see animation.ts for the
 * per-cluster version used while the grid is still assembling.
 */
export function applyColorBlend(ctx: CanvasRenderingContext2D, plan: MosaicPlan, cellPx: number): void {
  const size = plan.grid * cellPx;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = BLEND_ALPHA;
  ctx.drawImage(plan.targetColors, 0, 0, plan.grid, plan.grid, 0, 0, size, size);
  ctx.restore();
}

/** Draws every cell of the plan at rest, fully blended — used for the JPEG export and as the base for GIF/video final-frame holds. */
export function renderMosaicStatic(ctx: CanvasRenderingContext2D, plan: MosaicPlan, cellPx: number): void {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  for (let y = 0; y < plan.grid; y++) {
    for (let x = 0; x < plan.grid; x++) {
      const tile = plan.tileImages[plan.assignment[y * plan.grid + x]];
      if (tile) ctx.drawImage(tile, x * cellPx, y * cellPx, cellPx, cellPx);
    }
  }
  applyColorBlend(ctx, plan, cellPx);
}
