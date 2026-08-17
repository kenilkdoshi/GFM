import { useEffect, useRef, useState } from 'react';

import { createAnimationDriver, TOTAL_MS } from '../mosaic/animation';
import { computeMosaicPlan } from '../mosaic/engine';
import {
  renderJpeg,
  renderHighResPreview,
  recordAnimationVideo,
  renderGifFallback,
  type AnimatedExport,
} from '../mosaic/exportPipeline';
import {
  CancelledError,
  GRID,
  LOW_END_GRID,
  displayRenderSize,
  isLowEndDevice,
  type CancelToken,
  type CapturedPhoto,
  type MosaicPlan,
  type MosaicProgress,
} from '../mosaic/types';

const lowEnd = isLowEndDevice();
const grid = lowEnd ? LOW_END_GRID : GRID;
const recordFps = lowEnd ? 30 : 60;

/**
 * The build IS the loading screen. Tiles assemble live on a canvas while the
 * export JPEG and animation encode in the background — that background work
 * shares nothing with the display canvas (each render target owns its own
 * offscreen canvas + animation driver), so it can't stutter what the visitor
 * is watching.
 */
export default function BuildScreen({
  photo,
  onDone,
}: {
  photo: CapturedPhoto;
  onDone: (
    photo: CapturedPhoto,
    plan: MosaicPlan,
    jpegBlob: Blob,
    previewUrl: string,
    animated: AnimatedExport | null
  ) => void;
}) {
  const [progress, setProgress] = useState<MosaicProgress>({ phase: 'tiles', value: 0 });
  const [assembling, setAssembling] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const doneRef = useRef(false);
  const rafRef = useRef(0);

  useEffect(() => {
    const token: CancelToken = { cancelled: false };
    let animDone = false;
    let encodeResult: { jpegBlob: Blob; previewUrl: string; animated: AnimatedExport | null } | null = null;

    function maybeFinish(plan: MosaicPlan) {
      if (doneRef.current || !animDone || !encodeResult) return;
      doneRef.current = true;
      onDone(photo, plan, encodeResult.jpegBlob, encodeResult.previewUrl, encodeResult.animated);
    }

    computeMosaicPlan(photo, grid, token, setProgress)
      .then((plan) => {
        if (token.cancelled) return;
        setAssembling(true);

        // Display loop — what the visitor watches. Sized identically to the
        // RESULT screen's preview render (displayRenderSize), because this
        // canvas and that image are meant to be the same "demo moment".
        const canvas = canvasRef.current!;
        const displaySize = displayRenderSize();
        const cssSize = Math.min(window.innerWidth, window.innerHeight, 720);
        canvas.width = displaySize;
        canvas.height = displaySize;
        canvas.style.width = `${cssSize}px`;
        canvas.style.height = `${cssSize}px`;
        const ctx = canvas.getContext('2d')!;
        const displayCellPx = displaySize / plan.grid;
        const driver = createAnimationDriver(plan, displayCellPx);
        const start = performance.now();
        const tick = () => {
          const elapsed = performance.now() - start;
          driver.drawFrame(ctx, Math.min(elapsed, TOTAL_MS), displaySize);
          if (elapsed >= TOTAL_MS) {
            animDone = true;
            maybeFinish(plan);
            return;
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);

        // Background encode — entirely separate canvases, runs concurrently.
        void (async () => {
          const jpegBlob = await renderJpeg(plan);
          const previewBlob = await renderHighResPreview(plan);
          let animated = await recordAnimationVideo(plan, recordFps);
          if (!animated) animated = await renderGifFallback(plan);
          encodeResult = { jpegBlob, previewUrl: URL.createObjectURL(previewBlob), animated };
          maybeFinish(plan);
        })();
      })
      .catch((err) => {
        // A cancellation means *this run* was abandoned (StrictMode's
        // dev-mode double-effect, or a future re-mount) — the replacement
        // effect run is what actually finishes the mosaic, so it must not
        // be treated as a failure.
        if (err instanceof CancelledError) return;
        console.error('mosaic build failed', err);
        if (!doneRef.current) window.location.reload();
      });

    return () => {
      token.cancelled = true;
      cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo]);

  const label =
    progress.phase === 'tiles'
      ? 'Loading tiles'
      : progress.phase === 'analyze'
        ? 'Reading your photo'
        : progress.phase === 'match'
          ? 'Matching tiles'
          : 'Matching colours';

  return (
    <div className="screen-pad" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <canvas
        ref={canvasRef}
        style={{ borderRadius: 12, background: 'var(--surface)', maxWidth: '100%', display: assembling ? 'block' : 'none' }}
      />
      {!assembling && (
        <div style={{ marginTop: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <div className="spinner" />
          <p className="caption">{label}…</p>
        </div>
      )}
    </div>
  );
}
