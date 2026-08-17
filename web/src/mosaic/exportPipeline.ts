import { GIFEncoder, quantize, applyPalette } from 'gifenc';

import { createAnimationDriver, TOTAL_MS } from './animation';
import { renderMosaicStatic } from './engine';
import { displayRenderSize, EXPORT_SIZE, GIF_SIZE, type MosaicPlan } from './types';

/**
 * Everything that turns a MosaicPlan into a saveable file. Three outputs,
 * three very different techniques:
 *
 *  - JPEG: one static render at the export cell size. `canvas.toBlob` never
 *    carries the source photo's EXIF into the re-encoded bytes, so "strip
 *    EXIF" falls out of using a canvas at all rather than needing an
 *    explicit step. DPI tagging *does* need an explicit step — Canvas has no
 *    API for it — so `tagJpegDensity` patches the JFIF APP0 segment in place.
 *  - MP4/WebM: MediaRecorder against a hidden export-resolution canvas,
 *    driven by the same deterministic animation as the on-screen build.
 *  - GIF: a fallback for browsers without usable MediaRecorder/captureStream,
 *    via a pure-JS encoder (gifenc) so "Save animation" always has something
 *    to save.
 */

const WORDMARK = 'goformosaic.com';

/**
 * The spec asks for a wordmark "in the export's bottom margin (outside the
 * mosaic area)" on an image that elsewhere must be exactly 720x720 — those
 * two constraints can't both hold literally (a margin outside a 720x720
 * mosaic makes the file bigger than 720x720). Resolved in favour of the hard
 * 720x720 requirement: the mosaic fills the full frame and the wordmark is a
 * small inset pill in the bottom-right corner, not a full-width bar, so nothing
 * is stamped across the photo itself.
 */
function drawWordmark(ctx: CanvasRenderingContext2D, size: number): void {
  const fontSize = Math.round(size * 0.024);
  ctx.save();
  ctx.font = `600 ${fontSize}px system-ui, -apple-system, sans-serif`;
  const textWidth = ctx.measureText(WORDMARK).width;
  const padX = fontSize * 0.7;
  const padY = fontSize * 0.5;
  const boxW = textWidth + padX * 2;
  const boxH = fontSize + padY * 2;
  const margin = size * 0.02;
  const x = size - margin - boxW;
  const y = size - margin - boxH;
  const r = boxH / 2;

  ctx.fillStyle = 'rgba(6,6,8,0.55)';
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + boxW, y, x + boxW, y + boxH, r);
  ctx.arcTo(x + boxW, y + boxH, x, y + boxH, r);
  ctx.arcTo(x, y + boxH, x, y, r);
  ctx.arcTo(x, y, x + boxW, y, r);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.textBaseline = 'middle';
  ctx.fillText(WORDMARK, x + padX, y + boxH / 2 + fontSize * 0.05);
  ctx.restore();
}

/** Patches the JFIF APP0 density fields to 72dpi in place. No-op if the encoder didn't emit one. */
function tagJpegDensity72dpi(bytes: Uint8Array): Uint8Array {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes; // not a JPEG
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    if (marker === 0xd8 || marker === 0xd9) break; // SOI/EOI carry no length
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (
      marker === 0xe0 &&
      bytes[offset + 4] === 0x4a &&
      bytes[offset + 5] === 0x46 &&
      bytes[offset + 6] === 0x49 &&
      bytes[offset + 7] === 0x46 &&
      bytes[offset + 8] === 0x00
    ) {
      // APP0 "JFIF\0": units(1) + Xdensity(2) + Ydensity(2) follow the version bytes.
      const densityOffset = offset + 4 + 5 + 2;
      bytes[densityOffset] = 1; // dots per inch
      bytes[densityOffset + 1] = 0;
      bytes[densityOffset + 2] = 72;
      bytes[densityOffset + 3] = 0;
      bytes[densityOffset + 4] = 72;
      return bytes;
    }
    if (marker === 0xda) break; // start of scan — no more markers before entropy data
    offset += 2 + length;
  }
  return bytes;
}

export async function renderJpeg(plan: MosaicPlan): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = EXPORT_SIZE;
  canvas.height = EXPORT_SIZE;
  const ctx = canvas.getContext('2d')!;
  renderMosaicStatic(ctx, plan, EXPORT_SIZE / plan.grid);
  drawWordmark(ctx, EXPORT_SIZE);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.78));
  if (!blob) throw new Error('Failed to encode the mosaic.');
  const buffer = new Uint8Array(await blob.arrayBuffer());
  return new Blob([tagJpegDensity72dpi(buffer) as BlobPart], { type: 'image/jpeg' });
}

/**
 * The same static mosaic as `renderJpeg`, but at display resolution (see
 * `displayRenderSize`) instead of the 720x720 export size, and with no
 * wordmark. This is what the RESULT screen's auto-zoom reveal shows — the
 * two-render-target design only holds if the on-screen "demo moment" never
 * touches the low-res export, so this is a genuinely separate render, not a
 * resize of the JPEG.
 */
export async function renderHighResPreview(plan: MosaicPlan): Promise<Blob> {
  const size = displayRenderSize();
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  renderMosaicStatic(ctx, plan, size / plan.grid);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
  if (!blob) throw new Error('Failed to render the preview.');
  return blob;
}

export type AnimatedExport = { blob: Blob; kind: 'mp4' | 'webm' | 'gif' };

function pickVideoMimeType(): { mime: string; kind: 'mp4' | 'webm' } | null {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates: Array<{ mime: string; kind: 'mp4' | 'webm' }> = [
    { mime: 'video/mp4;codecs=avc1.42E01E', kind: 'mp4' },
    { mime: 'video/mp4', kind: 'mp4' },
    { mime: 'video/webm;codecs=vp9', kind: 'webm' },
    { mime: 'video/webm;codecs=vp8', kind: 'webm' },
    { mime: 'video/webm', kind: 'webm' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mime)) return c;
  }
  return null;
}

/**
 * Records the same gather animation the visitor watched live, off a hidden
 * export-resolution canvas. Returns null when MediaRecorder/captureStream
 * aren't usable so the caller can fall back to a GIF.
 */
export function recordAnimationVideo(plan: MosaicPlan, fps: number): Promise<AnimatedExport | null> {
  const canvas = document.createElement('canvas');
  canvas.width = EXPORT_SIZE;
  canvas.height = EXPORT_SIZE;
  const ctx = canvas.getContext('2d')!;
  const cellPx = EXPORT_SIZE / plan.grid;

  const picked = pickVideoMimeType();
  const captureStream = (canvas as HTMLCanvasElement & { captureStream?: (fps?: number) => MediaStream })
    .captureStream;
  if (!picked || !captureStream) return Promise.resolve(null);

  return new Promise((resolve) => {
    let recorder: MediaRecorder;
    let stream: MediaStream;
    try {
      stream = captureStream.call(canvas, fps);
      recorder = new MediaRecorder(stream, { mimeType: picked.mime, videoBitsPerSecond: 2_000_000 });
    } catch {
      resolve(null);
      return;
    }

    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };

    const driver = createAnimationDriver(plan, cellPx);
    let rafId = 0;
    let startTime = performance.now();
    let pausedAt = 0;
    let pausedMs = 0;

    // Backgrounding the tab mid-record pauses the recorder rather than
    // letting it capture a run of frozen frames while rAF is throttled.
    function onVisibility() {
      if (document.hidden) {
        if (recorder.state === 'recording') {
          recorder.pause();
          pausedAt = performance.now();
        }
      } else if (recorder.state === 'paused') {
        pausedMs += performance.now() - pausedAt;
        recorder.resume();
      }
    }
    document.addEventListener('visibilitychange', onVisibility);

    function tick() {
      if (recorder.state === 'paused') {
        rafId = requestAnimationFrame(tick);
        return;
      }
      const elapsed = performance.now() - startTime - pausedMs;
      driver.drawFrame(ctx, Math.min(elapsed, TOTAL_MS), EXPORT_SIZE);
      if (elapsed >= TOTAL_MS) {
        recorder.stop();
        return;
      }
      rafId = requestAnimationFrame(tick);
    }

    recorder.onstop = () => {
      document.removeEventListener('visibilitychange', onVisibility);
      cancelAnimationFrame(rafId);
      stream.getTracks().forEach((t) => t.stop());
      if (!chunks.length) {
        resolve(null);
        return;
      }
      resolve({ blob: new Blob(chunks, { type: picked.mime }), kind: picked.kind });
    };
    recorder.onerror = () => {
      document.removeEventListener('visibilitychange', onVisibility);
      cancelAnimationFrame(rafId);
      stream.getTracks().forEach((t) => t.stop());
      resolve(null);
    };

    recorder.start();
    startTime = performance.now();
    rafId = requestAnimationFrame(tick);
  });
}

/** GIF fallback for browsers that can't record the canvas. */
export async function renderGifFallback(plan: MosaicPlan): Promise<AnimatedExport> {
  const cellPx = GIF_SIZE / plan.grid;
  const canvas = document.createElement('canvas');
  canvas.width = GIF_SIZE;
  canvas.height = GIF_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const driver = createAnimationDriver(plan, cellPx);

  const gif = GIFEncoder();
  const frameDelayMs = 50; // 20fps
  const frameCount = Math.round(TOTAL_MS / frameDelayMs);

  for (let i = 0; i < frameCount; i++) {
    const elapsed = Math.min(i * frameDelayMs, TOTAL_MS);
    driver.drawFrame(ctx, elapsed, GIF_SIZE);
    const { data } = ctx.getImageData(0, 0, GIF_SIZE, GIF_SIZE);
    const palette = quantize(data, 256);
    const index = applyPalette(data, palette);
    gif.writeFrame(index, GIF_SIZE, GIF_SIZE, { palette, delay: frameDelayMs });
    if (i % 8 === 0) await new Promise((r) => setTimeout(r, 0));
  }
  gif.finish();

  return { blob: new Blob([gif.bytes() as BlobPart], { type: 'image/gif' }), kind: 'gif' };
}
