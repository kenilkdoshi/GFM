import { yieldToUI } from './sampling';
import { CancelledError, TILE_SAMPLE_SIZE, type CancelToken } from './types';

/**
 * The curated tile pack: 23 real photos shipped in public/tiles/pack/,
 * cut into a pool of small crops that the colour-matcher chooses from.
 *
 * Each source photo is cropped into a grid of *square* patches (sized off
 * its shorter edge, so nothing gets stretched) rather than one crop per
 * photo — 23 source images would otherwise be a pool of only 23 tiles, far
 * too few to cover a 3600-cell grid without heavy, obvious repetition.
 */
const PACK_FILES = [
  'adam-khan-Ru3c1ksQ0MQ-unsplash.jpg',
  'aditya-chinchure-2yN10KHNTzM-unsplash.jpg',
  'alice-triquet-HeEJU3nrg_0-unsplash.jpg',
  'ampersand-studios-pp_oXEb2H48-unsplash.jpg',
  'asael-pena-J6VmHgtFM4k-unsplash.jpg',
  'caio-silva-l3mNDwVVT10-unsplash.jpg',
  'cayetano-gil-IIN1k30xGBw-unsplash.jpg',
  'connor-jolley-y1-jwAqBAoo-unsplash.jpg',
  'conor-samuel-Onadzzr1yBU-unsplash.jpg',
  'davide-colonna-S7V8vXb9FyY-unsplash.jpg',
  'derek-sutton-sss0DlUxfGY-unsplash.jpg',
  'devon-hawkins-8Io3lsCt2X8-unsplash.jpg',
  'ian-wagg-sfyD5fNmDwk-unsplash.jpg',
  'jeremy-allouche-LLc-bFnJJ1o-unsplash.jpg',
  'juan-rojas-M8M8lS-Rqcc-unsplash.jpg',
  'justine-milton-xr5whzQaers-unsplash.jpg',
  'kylie-anderson-aGDILBE1Kus-unsplash.jpg',
  'livia-widjaja-G3DZfDNciVQ-unsplash.jpg',
  'mark-koch-KiRlN3jjVNU-unsplash.jpg',
  'mike-cheshire-1VSK9Rk1wiQ-unsplash.jpg',
  'redd-francisco-DeChBE0mpbk-unsplash.jpg',
  'the-bialons-36B-WO8yCMs-unsplash.jpg',
  'wenhao-ji-udc3ZpF3zu8-unsplash.jpg',
];
/** Bump whenever PACK_FILES changes so cached Lab averages don't get matched against a different pack. */
const PACK_VERSION = 2;
export const PACK_ID = `pack-v${PACK_VERSION}-${PACK_FILES.length}`;

const CROPS_PER_SHORT_EDGE = 8;

function assertLive(token: CancelToken) {
  if (token.cancelled) throw new CancelledError();
}

/** Crops a square region and downsamples it in one native call where supported. */
async function cropAndResize(bitmap: ImageBitmap, sx: number, sy: number, s: number, size: number): Promise<CanvasImageSource> {
  try {
    return await createImageBitmap(bitmap, sx, sy, s, s, {
      resizeWidth: size,
      resizeHeight: size,
      resizeQuality: 'high',
    });
  } catch {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, sx, sy, s, s, 0, 0, size, size);
    return canvas;
  }
}

export type TilePool = {
  id: string;
  /** Each image already rendered at renderSize x renderSize. */
  images: CanvasImageSource[];
  /** images.length * TILE_SAMPLE_SIZE^2 RGBA bytes, for colour analysis. */
  samples: Uint8Array;
};

export async function loadTilePack(
  renderSize: number,
  token: CancelToken,
  onProgress: (v: number) => void
): Promise<TilePool> {
  const per = TILE_SAMPLE_SIZE * TILE_SAMPLE_SIZE * 4;
  const images: CanvasImageSource[] = [];
  const sampleChunks: Uint8Array[] = [];

  const scratch = document.createElement('canvas');
  scratch.width = TILE_SAMPLE_SIZE;
  scratch.height = TILE_SAMPLE_SIZE;
  const sctx = scratch.getContext('2d', { willReadFrequently: true })!;

  for (let f = 0; f < PACK_FILES.length; f++) {
    assertLive(token);
    const res = await fetch(`/tiles/pack/${PACK_FILES[f]}`);
    const bitmap = await createImageBitmap(await res.blob());

    const patch = Math.min(bitmap.width, bitmap.height) / CROPS_PER_SHORT_EDGE;
    const cols = Math.floor(bitmap.width / patch);
    const rows = Math.floor(bitmap.height / patch);

    for (let ry = 0; ry < rows; ry++) {
      for (let rx = 0; rx < cols; rx++) {
        assertLive(token);
        const crop = await cropAndResize(bitmap, rx * patch, ry * patch, patch, renderSize);
        images.push(crop);

        sctx.clearRect(0, 0, TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE);
        sctx.drawImage(crop, 0, 0, TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE);
        const data = sctx.getImageData(0, 0, TILE_SAMPLE_SIZE, TILE_SAMPLE_SIZE).data;
        sampleChunks.push(new Uint8Array(data.buffer.slice(0)));
      }
    }
    onProgress((f + 1) / PACK_FILES.length);
    await yieldToUI();
  }

  const samples = new Uint8Array(images.length * per);
  sampleChunks.forEach((chunk, i) => samples.set(chunk, i * per));

  return { id: PACK_ID, images, samples };
}
