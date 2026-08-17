import { useEffect, useRef, useState } from 'react';

import type { AnimatedExport } from '../mosaic/exportPipeline';
import type { MosaicPlan } from '../mosaic/types';
import { saveOrShare } from '../lib/share';

const IDLE_WIPE_MS = 90_000;
// A fixed off-centre focal point rather than a random one: it's deterministic
// (matches the "same mosaic, same reveal" principle used throughout) and
// avoids landing the zoom on an empty/background-heavy corner by chance.
const ZOOM_ORIGIN = '63% 41%';
const ZOOM_IN_START_MS = 400;
const ZOOM_IN_MS = 5000;
const ZOOM_HOLD_MS = 1800;
const ZOOM_OUT_MS = 5000;
const ZOOM_SCALE = 2.3;

export default function ResultScreen({
  plan,
  previewUrl,
  jpegBlob,
  animated,
  onStartOver,
}: {
  plan: MosaicPlan;
  /** Display-resolution render (see displayRenderSize) — what the reveal zooms into. Not the downloadable file. */
  previewUrl: string;
  jpegBlob: Blob;
  animated: AnimatedExport | null;
  onStartOver: () => void;
}) {
  // A single in-then-out reveal, not a loop: proves the tiles are real
  // photos, then returns to the full mosaic so the visitor can actually see
  // what they're about to save.
  const [zoom, setZoom] = useState({ scale: 1, durationMs: ZOOM_IN_MS });
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [savingAnim, setSavingAnim] = useState(false);
  const idleTimer = useRef(0);

  useEffect(() => {
    const zoomIn = setTimeout(() => setZoom({ scale: ZOOM_SCALE, durationMs: ZOOM_IN_MS }), ZOOM_IN_START_MS);
    const zoomOut = setTimeout(
      () => setZoom({ scale: 1, durationMs: ZOOM_OUT_MS }),
      ZOOM_IN_START_MS + ZOOM_IN_MS + ZOOM_HOLD_MS
    );
    return () => {
      clearTimeout(zoomIn);
      clearTimeout(zoomOut);
    };
  }, []);

  useEffect(() => {
    function resetIdle() {
      clearTimeout(idleTimer.current);
      // The captured photo lives only as long as the visitor is at the booth —
      // 90s of inactivity here is the same privacy boundary as tapping "Start over".
      idleTimer.current = window.setTimeout(onStartOver, IDLE_WIPE_MS);
    }
    resetIdle();
    window.addEventListener('pointerdown', resetIdle);
    window.addEventListener('touchstart', resetIdle);
    return () => {
      clearTimeout(idleTimer.current);
      window.removeEventListener('pointerdown', resetIdle);
      window.removeEventListener('touchstart', resetIdle);
    };
  }, [onStartOver]);

  async function handleSavePhoto() {
    setSavingPhoto(true);
    await saveOrShare(jpegBlob, 'goformosaic', 'My mosaic — goformosaic.com');
    setSavingPhoto(false);
  }

  async function handleSaveAnimation() {
    if (!animated) return;
    setSavingAnim(true);
    await saveOrShare(animated.blob, 'goformosaic-animation', 'My mosaic — goformosaic.com');
    setSavingAnim(false);
  }

  return (
    <div className="screen-pad" style={{ padding: 'var(--space-lg)' }}>
      <div style={{ flex: 1, borderRadius: 16, overflow: 'hidden', position: 'relative', background: 'var(--surface)' }}>
        <img
          src={previewUrl}
          alt="Your mosaic"
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            transformOrigin: ZOOM_ORIGIN,
            transform: `scale(${zoom.scale})`,
            transition: `transform ${zoom.durationMs}ms cubic-bezier(0.22, 0.61, 0.36, 1)`,
            display: 'block',
          }}
        />
      </div>

      <p className="caption" style={{ textAlign: 'center', margin: '12px 0 0' }}>
        {plan.grid * plan.grid} real photo tiles, colour-matched to your shot
      </p>

      <div className="stack" style={{ marginTop: 20 }}>
        <button className="btn btn-primary" onClick={handleSavePhoto} disabled={savingPhoto}>
          {savingPhoto ? 'Saving…' : 'Save photo'}
        </button>
        {animated && (
          <button className="btn btn-secondary" onClick={handleSaveAnimation} disabled={savingAnim}>
            {savingAnim ? 'Saving…' : 'Save animation'}
          </button>
        )}
        <button className="btn btn-ghost" onClick={onStartOver}>
          Start over
        </button>
      </div>
    </div>
  );
}
