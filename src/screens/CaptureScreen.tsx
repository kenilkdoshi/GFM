import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import CameraCapture from '../components/CameraCapture';
import PermissionNotice from '../components/PermissionNotice';
import type { CameraFacing, CameraHandle, CameraPermission } from '../components/cameraTypes';
import { pickSourceImage } from '../lib/picker';
import type { CapturedPhoto } from '../mosaic/types';
import { colors, radius, space, typography } from '../theme';

type Props = {
  onCaptured: (photo: CapturedPhoto) => void;
};

/**
 * Camera-first: the preview is the screen, and chrome is limited to the three
 * things you can do here — pick an existing photo, shoot, flip.
 */
export default function CaptureScreen({ onCaptured }: Props) {
  const insets = useSafeAreaInsets();
  const cameraRef = useRef<CameraHandle | null>(null);
  const [facing, setFacing] = useState<CameraFacing>('back');
  const [permission, setPermission] = useState<CameraPermission>('pending');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Stable identity: the web capture component re-acquires the media stream
  // whenever this changes.
  const handlePermission = useCallback((state: CameraPermission) => {
    setPermission(state);
  }, []);
  const handleError = useCallback((message: string) => setError(message), []);

  const shoot = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const photo = await cameraRef.current?.capture();
      if (photo) onCaptured(photo);
      else setError('The camera did not return a photo. Try again.');
    } finally {
      setBusy(false);
    }
  }, [busy, onCaptured]);

  const fromGallery = useCallback(async () => {
    setError(null);
    const photo = await pickSourceImage();
    if (photo) onCaptured(photo);
  }, [onCaptured]);

  const blocked = permission === 'denied' || permission === 'unavailable';

  return (
    <View style={styles.root}>
      <CameraCapture
        ref={cameraRef}
        facing={facing}
        onPermissionChange={handlePermission}
        onError={handleError}
      />

      {blocked ? (
        <PermissionNotice state={permission} onPickFromGallery={fromGallery} />
      ) : (
        <>
          <View style={[styles.topBar, { paddingTop: insets.top + space.md }]}>
            <Text style={styles.brand}>Mosaic</Text>
          </View>

          {error ? (
            <View style={[styles.error, { top: insets.top + 56 }]}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <View style={[styles.bottomBar, { paddingBottom: insets.bottom + space.xl }]}>
            <RoundButton label="Photos" onPress={fromGallery} accessibilityLabel="Choose a photo from your library" />

            <Pressable
              onPress={shoot}
              disabled={busy || permission !== 'granted'}
              accessibilityRole="button"
              accessibilityLabel="Take photo"
              style={({ pressed }) => [
                styles.shutterOuter,
                pressed && styles.shutterPressed,
                (busy || permission !== 'granted') && styles.shutterDisabled,
              ]}
            >
              <View style={styles.shutterInner} />
            </Pressable>

            <RoundButton
              label="Flip"
              onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))}
              accessibilityLabel="Switch between front and back camera"
            />
          </View>
        </>
      )}
    </View>
  );
}

function RoundButton({
  label,
  onPress,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  accessibilityLabel: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.roundButton, pressed && { opacity: 0.6 }]}
    >
      <Text style={styles.roundLabel}>{label}</Text>
    </Pressable>
  );
}

const SHUTTER = 76;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: space.xl,
    paddingBottom: space.md,
    alignItems: 'center',
  },
  brand: { ...typography.body, fontWeight: '600', letterSpacing: 2, textTransform: 'uppercase' },

  error: {
    position: 'absolute',
    left: space.xl,
    right: space.xl,
    backgroundColor: colors.scrim,
    borderRadius: radius.md,
    padding: space.md,
  },
  errorText: { ...typography.caption, color: colors.danger, textAlign: 'center' },

  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: space.xl,
    paddingHorizontal: space.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    // A scrim rather than a solid bar: the preview stays the hero.
    backgroundColor: 'rgba(6,6,8,0.35)',
  },
  roundButton: {
    width: 64,
    height: 44,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.scrim,
  },
  roundLabel: { ...typography.caption, color: colors.text, fontWeight: '600' },

  shutterOuter: {
    width: SHUTTER,
    height: SHUTTER,
    borderRadius: SHUTTER / 2,
    borderWidth: 3,
    borderColor: colors.shutter,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterPressed: { transform: [{ scale: 0.94 }] },
  shutterDisabled: { opacity: 0.4 },
  shutterInner: {
    width: SHUTTER - 16,
    height: SHUTTER - 16,
    borderRadius: (SHUTTER - 16) / 2,
    backgroundColor: colors.shutter,
  },
});
