import { createMatcherRuntime } from './matcherRuntime';
import type { MatchPayload, MatchResult } from './matcherTypes';
import { getBundledTiles } from './proceduralTiles';
import { boxDownsample, yieldToUI } from './sampling';
import { readTileLab, writeTileLab } from './tileCache';
import {
  CancelledError,
  TILE_SAMPLE_SIZE,
  gridDimensions,
  outputDimensions,
  repetitionPenalties,
  type CancelToken,
  type MosaicOutput,
  type MosaicRequest,
  type TileSource,
} from './types';

/**
 * Web engine: Canvas2D for decode/compositing, a Web Worker for the colour
 * analysis and nearest-neighbour matching.
 *
 * Split of labour is deliberate. Bitmaps stay on the main thread because
 * transferring an ImageBitmap moves ownership and we need them back for
 * compositing; what crosses to the worker is a few hundred KB of 16x16 tile
 * samples plus the downscaled target, which is the part that's actually
 * CPU-bound.
 */

function assertLive(token: CancelToken) {
  if (token.cancelled) throw new CancelledError();
}

// ---------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------

async function loadBitmap(uri: string): Promise<ImageBitmap> {
  const response = await fetch(uri);
  const blob = await response.blob();
  return createImageBitmap(blob);
}

async function bufferToBitmap(
  pixels: Uint8Array,
  width: number,
  height: number
): Promise<CanvasImageSource> {
  const data = new ImageData(new Uint8ClampedArray(pixels), width, height);
  try {
    return await createImageBitmap(data);
  } catch {
    // Safari has historically been picky about createImageBitmap(ImageData);
    // painting to a canvas first always works.
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.putImageData(data, 0, 0);
    return canvas;
  }
}

type LoadedTiles = {
  images: CanvasImageSource[];
  /** tileCount * TILE_SAMPLE_SIZE^2 RGBA bytes, or null when Lab was cached. */
  samples: Uint8Array | null;
  cachedLab: Float32Array | null;
};

async function loadTiles(
  source: TileSource,
  token: CancelToken,
  onProgress: (v: number) => void
): Promise<LoadedTiles> {
  const expectedCount = source.kind === 'bundled' ? source.count : source.uris.length;
  const cachedLab = await readTileLab(source.id, expectedCount);

  const per = TILE_SAMPLE_SIZE * TILE_SAMPLE_SIZE * 4;
  const images: CanvasImageSource[] = [];
  const samples = cachedLab ? null : new Uint8Array(expectedCount * per);

  // One scratch canvas, reused for every tile that needs sampling.
  const scratch = document.createElement('canvas');
  scratch.width = TILE_SAMPLE_SIZE;
  scratch.height = TILE_SAMPLE_SIZE;
  const sctx = scratch.getContext('2d', { willReadFrequently: true })!;

  if (source.kind === 'bundled') {
    const tiles = getBundledTiles(source.count);
    for (let i = 0; i < tiles.length; i++) {
      assertLive(token);
      const tile = tiles[i];
      images.push(await bufferToBitmap(tile.pixels, tile.width, tile.height));
      if (samples) {
        // Pixels are already in memory — no canvas round-trip needed.
        samples.set(boxDownsample(tile.pixels, tile.width, tile.height, TILE_SAMPLE_SIZE), i * per);
      }
      if (i % 16 === 0) {
        onProgress(i / tiles.length);
        await yieldToUI();
      }
    }
  } else {
    for (let i = 0; i < source.uris.length; i++) {
      assertLive(token);
      try {
        const bitmap = await loadBitmap(source.uris[i]);
        // Sample against the slot this image actually landed in: earlier URIs
        // may have failed to decode, so `i` and the tile index can diverge.
        const slot = images.length;
        images.push(bitmap);
        if (samples) {
          sctx.clearRect(0, 0, TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE);
          sctx.drawImage(bitmap, 0, 0, TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE);
          const data = sctx.getImageData(0, 0, TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE).data;
          samples.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), slot * per);
        }
      } catch {
        // Skip anything that fails to decode rather than failing the run.
      }
      onProgress((i + 1) / source.uris.length);
      if (i % 8 === 0) await yieldToUI();
    }
  }

  if (!images.length) throw new Error('No usable tile images in the selected source.');

  // Decode failures shift every subsequent tile index, so a cached Lab table
  // built from the full set no longer lines up. Re-analyse in that case.
  if (images.length !== expectedCount) {
    const trimmed = samples
      ? samples.slice(0, images.length * per)
      : await resample(images, sctx);
    return { images, samples: trimmed, cachedLab: null };
  }

  return { images, samples, cachedLab };
}

async function resample(
  images: CanvasImageSource[],
  sctx: CanvasRenderingContext2D
): Promise<Uint8Array> {
  const per = TILE_SAMPLE_SIZE * TILE_SAMPLE_SIZE * 4;
  const out = new Uint8Array(images.length * per);
  for (let i = 0; i < images.length; i++) {
    sctx.clearRect(0, 0, TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE);
    sctx.drawImage(images[i], 0, 0, TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE);
    const data = sctx.getImageData(0, 0, TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE).data;
    out.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), i * per);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Worker
// ---------------------------------------------------------------------------

let workerUrl: string | null = null;

/**
 * Builds the worker by stringifying the matcher factory. See the long comment
 * in `matcherRuntime.ts` for why this is done rather than pointing a bundler
 * at a separate worker entry file.
 */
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
    return null; // e.g. a CSP that forbids blob: workers.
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
      if (msg.type === 'progress') {
        onProgress(msg.value);
      } else if (msg.type === 'done') {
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

    // Deliberately *not* transferring the buffers: transfer neuters them on
    // this side, which would make the main-thread fallback below impossible if
    // the worker turns out to be unusable. A structured clone of ~300 KB of
    // tile samples is not worth that fragility.
    worker.postMessage({ type: 'match', payload });
  });
}

/** Main-thread fallback: same algorithm, chunked so the UI keeps breathing. */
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

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

let lastObjectUrl: string | null = null;

export async function generateMosaic(request: MosaicRequest): Promise<MosaicOutput> {
  const { source, settings, onProgress, token } = request;

  const bitmap = await loadBitmap(source.uri);
  assertLive(token);

  const { gridW, gridH } = gridDimensions(
    { width: bitmap.width, height: bitmap.height },
    settings.gridWidth
  );
  const { cell, outW, outH } = outputDimensions(gridW, gridH, settings.maxOutput);

  // 1. Tiles ---------------------------------------------------------------
  onProgress({ phase: 'tiles', value: 0 });
  const tiles = await loadTiles(settings.tileSource, token, (v) =>
    onProgress({ phase: 'tiles', value: v })
  );
  assertLive(token);

  // 2. Target colours: the source at exactly one pixel per cell -------------
  onProgress({ phase: 'analyze', value: 0.2 });
  const small = document.createElement('canvas');
  small.width = gridW;
  small.height = gridH;
  const sctx = small.getContext('2d', { willReadFrequently: true })!;
  sctx.drawImage(bitmap, 0, 0, gridW, gridH);
  const targets = new Uint8Array(sctx.getImageData(0, 0, gridW, gridH).data.buffer.slice(0));

  // 3. Match ---------------------------------------------------------------
  const tileCount = tiles.images.length;
  const penalties = repetitionPenalties(settings.repetition, gridW * gridH, tileCount);
  const payload: MatchPayload = {
    gridW,
    gridH,
    targets,
    tileCount,
    sampleSize: TILE_SAMPLE_SIZE,
    samples: tiles.samples ?? undefined,
    tileLab: tiles.cachedLab ?? undefined,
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
      // A cancellation is the user's decision and must not be retried; any
      // other worker failure (CSP, an old browser) falls back to the main
      // thread so the mosaic still gets made.
      if (err instanceof CancelledError) throw err;
      result = await matchOnMainThread(payload, token, reportMatch);
    }
  } else {
    result = await matchOnMainThread(payload, token, reportMatch);
  }
  assertLive(token);

  if (!tiles.cachedLab) {
    void writeTileLab(settings.tileSource.id, tileCount, result.tileLab);
  }

  // 4. Composite -----------------------------------------------------------
  onProgress({ phase: 'render', value: 0 });
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      const tile = tiles.images[result.assignment[y * gridW + x]];
      if (tile) ctx.drawImage(tile, x * cell, y * cell, cell, cell);
    }
    if (y % 8 === 0) {
      assertLive(token);
      onProgress({ phase: 'render', value: y / gridH });
      await yieldToUI();
    }
  }

  // 5. Colour blend --------------------------------------------------------
  // One nearest-neighbour upscale of the per-cell target image at the blend
  // alpha is exactly equivalent to tinting each tile individually toward its
  // cell colour — and it's one draw call instead of tens of thousands.
  if (settings.blend > 0) {
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = settings.blend;
    ctx.drawImage(small, 0, 0, gridW, gridH, 0, 0, outW, outH);
    ctx.restore();
  }

  // 6. Encode --------------------------------------------------------------
  onProgress({ phase: 'encode', value: 0.5 });
  assertLive(token);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.92)
  );
  if (!blob) throw new Error('Failed to encode the mosaic.');

  if (lastObjectUrl) URL.revokeObjectURL(lastObjectUrl);
  lastObjectUrl = URL.createObjectURL(blob);
  onProgress({ phase: 'encode', value: 1 });

  return {
    uri: lastObjectUrl,
    width: outW,
    height: outH,
    gridWidth: gridW,
    gridHeight: gridH,
    cellCount: gridW * gridH,
    tileCount,
  };
}
