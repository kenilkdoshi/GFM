import { Linking, Platform, StyleSheet, Text, View } from 'react-native';

import { colors, radius, space, typography } from '../theme';
import type { CameraPermission } from './cameraTypes';
import { Button } from './Controls';

type Props = {
  state: CameraPermission;
  onPickFromGallery: () => void;
};

/**
 * Shown in place of the preview when the camera isn't available.
 *
 * The important bit is that this is never a dead end: picking from the gallery
 * reaches every downstream feature, so a denied permission costs the user the
 * live preview and nothing else.
 */
export default function PermissionNotice({ state, onPickFromGallery }: Props) {
  const denied = state === 'denied';

  const body = denied
    ? Platform.OS === 'web'
      ? 'Your browser is blocking camera access for this site. Open the site settings from the padlock in the address bar, allow the camera, then reload the page.'
      : 'Camera access is turned off for Mosaic. Enable it in Settings to take a photo, or use a picture you already have.'
    : 'No camera is available on this device. You can still make a mosaic from a photo in your library.';

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <Text style={typography.title}>{denied ? 'Camera access needed' : 'No camera found'}</Text>
        <Text style={[typography.body, styles.body]}>{body}</Text>

        {denied && Platform.OS !== 'web' ? (
          // openSettings deep-links straight to this app's permission page.
          <Button
            label="Open Settings"
            variant="primary"
            onPress={() => void Linking.openSettings()}
            style={styles.action}
          />
        ) : null}

        <Button
          label="Choose a photo instead"
          variant={denied && Platform.OS !== 'web' ? 'secondary' : 'primary'}
          onPress={onPickFromGallery}
          style={styles.action}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
    backgroundColor: colors.bg,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.xl,
  },
  body: { marginTop: space.md, color: colors.textMuted, lineHeight: 21 },
  action: { marginTop: space.md },
});
