import {
  AlphaType,
  ColorType,
  FilterMode,
  ImageFormat,
  MipmapMode,
  Skia,
  type SkImage,
  type SkSurface,
} from '@shopify/react-native-skia';
import * as FileSystem from 'expo-file-system/legacy';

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
 * Native engine: Skia for decode, compositing and encoding; the shared
 * matcher runtime for colour work.
 *
 * On native the expensive pixel work (scaling, drawing tens of thousands of
 * tiles, JPEG encode) already happens in Skia's native code, off the JS
 * thread. What remains in JS is the Lab conversion and nearest-neighbour
 * search, which is driven here in row-sized chunks with an `await` between
 * them so the progress UI keeps painting and Cancel stays responsive.
 * See README ("Native threading") for the trade-off versus a worklet runtime.
 */

const IMAGE_INFO = (width: number, height: number) => ({
  width,
  height,
  colorType: ColorType.RGBA_8888,
  alphaType: AlphaType.Unpremul,
});

function assertLive(token: CancelToken) {
  if (token.cancelled) throw new CancelledError();
}

function makeSurface(width: number, height: number): SkSurface {
  const surface = Skia.Surface.MakeOffscreen(width, height);
  if (!surface) {
    throw new Error(
      `Could not allocate a ${width}x${height} drawing surface. Try a smaller output size.`
    );
  }
  return surface;
}

async function decodeImage(uri: string): Promise<SkImage> {
  const data = await Skia.Data.fromURI(uri);
  const image = Skia.Image.MakeImageFromEncoded(data);
  if (!image) throw new Error('Could not decode that image.');
  return image;
}

function imageFromPixels(pixels: Uint8Array, width: number, height: number): SkImage {
  const image = Skia.Image.MakeImage(
    IMAGE_INFO(width, height),
    Skia.Data.fromBytes(pixels),
    width * 4
  );
  if (!image) throw new Error('Could not build a tile image.');
  return image;
}

/** Renders `image` into a square of `size` px and reads the pixels back. */
function samplePixels(surface: SkSurface, image: SkImage, size: number): Uint8Array {
  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color('transparent'));
  canvas.drawImageRect(
    image,
    Skia.XYWHRect(0, 0, image.width(), image.height()),
    Skia.XYWHRect(0, 0, size, size),
    Skia.Paint()
  );
  const snapshot = surface.makeImageSnapshot();
  const px = snapshot.readPixels(0, 0, IMAGE_INFO(size, size));
  if (!px) throw new Error('Could not read tile pixels.');
  return new Uint8Array(px as Uint8Array);
}

type LoadedTiles = {
  images: SkImage[];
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
  const images: SkImage[] = [];
  const samples = cachedLab ? null : new Uint8Array(expectedCount * per);

  if (source.kind === 'bundled') {
    const tiles = getBundledTiles(source.count);
    for (let i = 0; i < tiles.length; i++) {
      assertLive(token);
      const tile = tiles[i];
      images.push(imageFromPixels(tile.pixels, tile.width, tile.height));
      if (samples) {
        // Already have the pixels in JS — box-filter them directly instead of
        // spinning up a Skia surface per tile.
        samples.set(boxDownsample(tile.pixels, tile.width, tile.height, TILE_SAMPLE_SIZE), i * per);
      }
      if (i % 24 === 0) {
        onProgress(i / tiles.length);
        await yieldToUI();
      }
    }
  } else {
    const scratch = samples ? makeSurface(TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE) : null;
    for (let i = 0; i < source.uris.length; i++) {
      assertLive(token);
      try {
        const image = await decodeImage(source.uris[i]);
        const slot = images.length;
        images.push(image);
        if (samples && scratch) {
          samples.set(samplePixels(scratch, image, TILE_SAMPLE_SIZE), slot * per);
        }
      } catch {
        // Skip undecodable images rather than failing the whole run.
      }
      onProgress((i + 1) / source.uris.length);
      if (i % 8 === 0) await yieldToUI();
    }
    scratch?.dispose?.();
  }

  if (!images.length) throw new Error('No usable tile images in the selected source.');

  if (images.length !== expectedCount) {
    // Indices shifted, so a cached table can't be trusted. Re-sample.
    let trimmed: Uint8Array;
    if (samples) {
      trimmed = samples.slice(0, images.length * per);
    } else {
      const scratch = makeSurface(TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE);
      trimmed = new Uint8Array(images.length * per);
      for (let i = 0; i < images.length; i++) {
        trimmed.set(samplePixels(scratch, images[i], TILE_SAMPLE_SIZE), i * per);
      }
      scratch.dispose?.();
    }
    return { images, samples: trimmed, cachedLab: null };
  }

  return { images, samples, cachedLab };
}

/** Drives the shared matcher in chunks, yielding between them. */
async function match(
  payload: MatchPayload,
  token: CancelToken,
  onProgress: (v: number) => void
): Promise<MatchResult> {
  const runtime = createMatcherRuntime();
  const job = runtime.begin(payload);
  while (!runtime.step(job, 6)) {
    assertLive(token);
    onProgress(job.rowsDone / job.totalRows);
    await yieldToUI();
  }
  onProgress(1);
  return { assignment: job.assignment, tileLab: job.tileLab };
}

export async function generateMosaic(request: MosaicRequest): Promise<MosaicOutput> {
  const { source, settings, onProgress, token } = request;

  const sourceImage = await decodeImage(source.uri);
  assertLive(token);

  const { gridW, gridH } = gridDimensions(
    { width: sourceImage.width(), height: sourceImage.height() },
    settings.gridWidth
  );
  const { cell, outW, outH } = outputDimensions(gridW, gridH, settings.maxOutput);

  // 1. Tiles ---------------------------------------------------------------
  onProgress({ phase: 'tiles', value: 0 });
  const tiles = await loadTiles(settings.tileSource, token, (v) =>
    onProgress({ phase: 'tiles', value: v })
  );
  assertLive(token);

  // 2. Target colours: one pixel per grid cell ------------------------------
  onProgress({ phase: 'analyze', value: 0.2 });
  const smallSurface = makeSurface(gridW, gridH);
  const smallCanvas = smallSurface.getCanvas();
  smallCanvas.clear(Skia.Color('black'));
  smallCanvas.drawImageRect(
    sourceImage,
    Skia.XYWHRect(0, 0, sourceImage.width(), sourceImage.height()),
    Skia.XYWHRect(0, 0, gridW, gridH),
    Skia.Paint()
  );
  const smallImage = smallSurface.makeImageSnapshot();
  const targetPixels = smallImage.readPixels(0, 0, IMAGE_INFO(gridW, gridH));
  if (!targetPixels) throw new Error('Could not read the source image.');
  const targets = new Uint8Array(targetPixels as Uint8Array);

  // 3. Match ---------------------------------------------------------------
  const tileCount = tiles.images.length;
  const penalties = repetitionPenalties(settings.repetition, gridW * gridH, tileCount);
  onProgress({ phase: 'match', value: 0 });
  const result = await match(
    {
      gridW,
      gridH,
      targets,
      tileCount,
      sampleSize: TILE_SAMPLE_SIZE,
      samples: tiles.samples ?? undefined,
      tileLab: tiles.cachedLab ?? undefined,
      ...penalties,
    },
    token,
    (v) => onProgress({ phase: 'match', value: v })
  );
  assertLive(token);

  if (!tiles.cachedLab) {
    void writeTileLab(settings.tileSource.id, tileCount, result.tileLab);
  }

  // 4. Composite -----------------------------------------------------------
  onProgress({ phase: 'render', value: 0 });
  const surface = makeSurface(outW, outH);
  const canvas = surface.getCanvas();
  canvas.clear(Skia.Color('black'));
  const paint = Skia.Paint();

  for (let y = 0; y < gridH; y++) {
    for (let x = 0; x < gridW; x++) {
      const tile = tiles.images[result.assignment[y * gridW + x]];
      if (!tile) continue;
      canvas.drawImageRect(
        tile,
        Skia.XYWHRect(0, 0, tile.width(), tile.height()),
        Skia.XYWHRect(x * cell, y * cell, cell, cell),
        paint
      );
    }
    if (y % 16 === 0) {
      assertLive(token);
      onProgress({ phase: 'render', value: y / gridH });
      await yieldToUI();
    }
  }

  // 5. Colour blend --------------------------------------------------------
  // Nearest-neighbour upscale of the one-pixel-per-cell image at the blend
  // alpha. Identical to tinting every tile individually, in a single draw.
  if (settings.blend > 0) {
    const blendPaint = Skia.Paint();
    blendPaint.setAlphaf(Math.max(0, Math.min(1, settings.blend)));
    canvas.drawImageRectOptions(
      smallImage,
      Skia.XYWHRect(0, 0, gridW, gridH),
      Skia.XYWHRect(0, 0, outW, outH),
      FilterMode.Nearest,
      MipmapMode.None,
      blendPaint
    );
  }

  // 6. Encode --------------------------------------------------------------
  onProgress({ phase: 'encode', value: 0.4 });
  assertLive(token);
  const snapshot = surface.makeImageSnapshot();
  const base64 = snapshot.encodeToBase64(ImageFormat.JPEG, 92);

  const dir = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
  // Index rather than a timestamp keeps the cache from growing without bound
  // while still changing the path enough to defeat the Image component's cache.
  const uri = `${dir}mosaic-${nextOutputIndex()}.jpg`;
  await FileSystem.writeAsStringAsync(uri, base64, {
    encoding: FileSystem.EncodingType.Base64,
  });

  smallSurface.dispose?.();
  surface.dispose?.();
  onProgress({ phase: 'encode', value: 1 });

  return {
    uri,
    width: outW,
    height: outH,
    gridWidth: gridW,
    gridHeight: gridH,
    cellCount: gridW * gridH,
    tileCount,
  };
}

let outputIndex = 0;
function nextOutputIndex(): number {
  outputIndex = (outputIndex + 1) % 8;
  return outputIndex;
}
