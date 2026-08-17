import { CameraView, useCameraPermissions } from 'expo-camera';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import type { CapturedPhoto } from '../mosaic/types';
import type { CameraCaptureProps, CameraHandle } from './cameraTypes';

/** Native live preview, backed by expo-camera. */
const CameraCapture = forwardRef<CameraHandle, CameraCaptureProps>(function CameraCapture(
  { facing, onPermissionChange, onError },
  ref
) {
  const cameraRef = useRef<CameraView | null>(null);
  const [permission, requestPermission] = useCameraPermissions();

  useEffect(() => {
    if (!permission) return;
    if (permission.granted) {
      onPermissionChange('granted');
    } else if (permission.canAskAgain) {
      // First run: ask immediately rather than making the user tap through an
      // interstitial to get to the thing they opened the app for.
      void requestPermission();
      onPermissionChange('pending');
    } else {
      onPermissionChange('denied');
    }
  }, [permission, requestPermission, onPermissionChange]);

  useImperativeHandle(
    ref,
    (): CameraHandle => ({
      async capture(): Promise<CapturedPhoto | null> {
        const camera = cameraRef.current;
        if (!camera) return null;
        try {
          const photo = await camera.takePictureAsync({
            quality: 0.92,
            skipProcessing: false,
            exif: false,
          });
          if (!photo) return null;
          return { uri: photo.uri, width: photo.width, height: photo.height };
        } catch (err) {
          onError?.(err instanceof Error ? err.message : 'Could not take a photo.');
          return null;
        }
      },
    }),
    [onError]
  );

  if (!permission?.granted) return <View style={styles.fill} />;

  return (
    <View style={styles.fill}>
      <CameraView
        ref={cameraRef}
        style={styles.fill}
        facing={facing === 'front' ? 'front' : 'back'}
        animateShutter={false}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#000' },
});

export default CameraCapture;
