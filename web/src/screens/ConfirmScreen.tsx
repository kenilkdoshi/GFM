import type { CapturedPhoto } from '../mosaic/types';

export default function ConfirmScreen({
  photo,
  onRetake,
  onUseThis,
}: {
  photo: CapturedPhoto;
  onRetake: () => void;
  onUseThis: () => void;
}) {
  return (
    <div style={{ position: 'relative', flex: 1, background: '#000' }}>
      <img src={photo.uri} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 'max(32px, env(safe-area-inset-bottom))',
          display: 'flex',
          gap: 12,
          padding: '0 24px',
        }}
      >
        <button className="btn btn-secondary" onClick={onRetake}>
          Retake
        </button>
        <button className="btn btn-primary" onClick={onUseThis}>
          Use this
        </button>
      </div>
    </div>
  );
}
