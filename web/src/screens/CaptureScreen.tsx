import { useCallback, useEffect, useRef, useState } from 'react';

import type { CapturedPhoto } from '../mosaic/types';

type Facing = 'user' | 'environment';
type Permission = 'pending' | 'granted' | 'denied' | 'unavailable';

/**
 * Full-screen live camera with exactly two controls. Falls back to a native
 * file input — still capture="user" so it opens the front camera directly on
 * phones that support it — when getUserMedia is denied or unavailable, so
 * the visitor gets a mosaic either way.
 */
export default function CaptureScreen({ onCaptured }: { onCaptured: (photo: CapturedPhoto) => void }) {
  const [facing, setFacing] = useState<Facing>('user');
  const [permission, setPermission] = useState<Permission>('pending');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setPermission('unavailable');
        return;
      }
      setPermission('pending');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1920 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {
            // Autoplay can be refused until a user gesture; the shutter tap
            // counts as one and the stream is already attached.
          });
        }
        setPermission('granted');
      } catch (err) {
        const name = (err as { name?: string })?.name;
        setPermission(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable');
      }
    }

    void start();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [facing]);

  const capture = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (facing === 'user') {
      // The preview is mirrored so the visitor sees themselves normally;
      // un-mirror the actual capture or every face/logo reads backwards.
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        onCaptured({ uri: URL.createObjectURL(blob), width: canvas.width, height: canvas.height });
      },
      'image/jpeg',
      0.92
    );
  }, [facing, onCaptured]);

  const onFileChosen = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const uri = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => onCaptured({ uri, width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => onCaptured({ uri, width: 0, height: 0 });
      img.src = uri;
    },
    [onCaptured]
  );

  const showFallback = permission === 'denied' || permission === 'unavailable';

  return (
    <div style={{ position: 'relative', flex: 1, background: '#000', overflow: 'hidden' }}>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        style={{
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transform: facing === 'user' ? 'scaleX(-1)' : undefined,
          display: showFallback ? 'none' : 'block',
        }}
      />

      {permission === 'pending' && !showFallback && (
        <div style={overlayCenterStyle}>
          <div className="spinner" />
        </div>
      )}

      {showFallback && (
        <div style={overlayCenterStyle}>
          <p className="body-text" style={{ textAlign: 'center', maxWidth: 280, marginBottom: 20 }}>
            {permission === 'denied' ? "Camera access wasn't allowed." : 'Camera not available on this device.'}
            <br />
            Choose a photo instead.
          </p>
          <button className="btn btn-primary" style={{ width: 220 }} onClick={() => fileInputRef.current?.click()}>
            Choose photo
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="user"
            style={{ display: 'none' }}
            onChange={onFileChosen}
          />
        </div>
      )}

      {!showFallback && (
        <div style={controlsStyle}>
          <button aria-label="Flip camera" onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))} style={flipButtonStyle}>
            <FlipIcon />
          </button>
          <button aria-label="Take photo" onClick={capture} disabled={permission !== 'granted'} style={shutterButtonStyle} />
          <div style={{ width: 52 }} />
        </div>
      )}
    </div>
  );
}

const overlayCenterStyle: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 24,
};

const controlsStyle: React.CSSProperties = {
  position: 'absolute',
  left: 0,
  right: 0,
  bottom: 'max(32px, env(safe-area-inset-bottom))',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  padding: '0 32px',
};

const shutterButtonStyle: React.CSSProperties = {
  width: 72,
  height: 72,
  borderRadius: '50%',
  background: 'var(--shutter)',
  border: '4px solid rgba(255,255,255,0.35)',
  cursor: 'pointer',
};

const flipButtonStyle: React.CSSProperties = {
  width: 52,
  height: 52,
  borderRadius: '50%',
  background: 'rgba(6,6,8,0.5)',
  border: '1px solid rgba(255,255,255,0.2)',
  color: '#fff',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
};

function FlipIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M4 4v5h5M20 20v-5h-5" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M4.5 12a7.5 7.5 0 0 1 13-5M19.5 12a7.5 7.5 0 0 1-13 5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
