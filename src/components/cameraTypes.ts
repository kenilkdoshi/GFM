import type { CapturedPhoto } from '../mosaic/types';

export type CameraFacing = 'front' | 'back';

export type CameraPermission = 'pending' | 'granted' | 'denied' | 'unavailable';

export type CameraHandle = {
  /** Grabs a frame. Resolves null if the camera isn't ready. */
  capture: () => Promise<CapturedPhoto | null>;
};

export type CameraCaptureProps = {
  facing: CameraFacing;
  onPermissionChange: (state: CameraPermission) => void;
  onError?: (message: string) => void;
};
