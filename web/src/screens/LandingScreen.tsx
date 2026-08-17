/** Loads while the visitor is still listening to the pitch — one button, no distractions. */
export default function LandingScreen({ onStart }: { onStart: () => void }) {
  return (
    <div className="screen-pad" style={{ alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
      <div style={{ fontSize: 15, fontWeight: 700, letterSpacing: 2, color: 'var(--accent)', marginBottom: 12 }}>
        GOFORMOSAIC
      </div>
      <h1 style={{ fontSize: 28, fontWeight: 700, margin: '0 0 12px', lineHeight: 1.25 }}>
        Turn your photo into
        <br />a mosaic of real photos
      </h1>
      <p className="body-text" style={{ color: 'var(--text-muted)', maxWidth: 320, margin: '0 0 40px' }}>
        Free, made from thousands of tiles colour-matched to your photo, ready in seconds.
      </p>
      <div style={{ width: '100%', maxWidth: 320 }}>
        <button className="btn btn-primary" onClick={onStart}>
          Start
        </button>
      </div>
    </div>
  );
}
