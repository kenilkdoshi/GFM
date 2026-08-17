import { createElement, forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { StyleSheet, View } from 'react-native';

import type { CapturedPhoto } from '../mosaic/types';
import type { CameraCaptureProps, CameraHandle } from './cameraTypes';

/**
 * Web live preview, backed by getUserMedia.
 *
 * react-native-web compiles to react-dom, so a raw <video> element can be
 * dropped straight into the tree from a .web.tsx file — which is far less
 * machinery than wrapping it in a custom RNW component.
 */
const CameraCapture = forwardRef<CameraHandle, CameraCaptureProps>(function CameraCapture(
  { facing, onPermissionChange, onError },
  ref
) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function start() {
      if (!navigator?.mediaDevices?.getUserMedia) {
        onPermissionChange('unavailable');
        return;
      }
      onPermissionChange('pending');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: facing === 'front' ? 'user' : 'environment',
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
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
            // counts as one, and the stream is already attached.
          });
        }
        onPermissionChange('granted');
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (name === 'NotAllowedError' || name === 'SecurityError') {
          onPermissionChange('denied');
        } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
          onPermissionChange('unavailable');
        } else {
          onPermissionChange('unavailable');
          onError?.(err instanceof Error ? err.message : 'Could not open the camera.');
        }
      }
    }

    void start();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
    // Re-acquiring on `facing` change is the whole point of the front/back toggle.
  }, [facing, onPermissionChange, onError]);

  useImperativeHandle(
    ref,
    (): CameraHandle => ({
      async capture(): Promise<CapturedPhoto | null> {
        const video = videoRef.current;
        if (!video || !video.videoWidth) return null;

        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;

        if (facing === 'front') {
          // The preview is mirrored, so mirror the capture too — otherwise the
          // photo comes out flipped relative to what the user just framed.
          ctx.translate(canvas.width, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(video, 0, 0);

        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', 0.92)
        );
        if (!blob) return null;

        return {
          uri: URL.createObjectURL(blob),
          width: canvas.width,
          height: canvas.height,
        };
      },
    }),
    [facing]
  );

  return (
    <View style={styles.fill}>
      {createElement('video', {
        ref: videoRef,
        autoPlay: true,
        playsInline: true,
        muted: true,
        style: {
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          transform: facing === 'front' ? 'scaleX(-1)' : undefined,
          backgroundColor: '#000',
        },
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#000', overflow: 'hidden' },
});

export default CameraCapture;
