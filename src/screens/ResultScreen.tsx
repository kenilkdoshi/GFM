import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/Controls';
import ZoomableImage from '../components/ZoomableImage';
import { saveImage, savedMessage, saveVerb, shareImage } from '../lib/output';
import type { MosaicOutput } from '../mosaic/types';
import { colors, space, typography } from '../theme';

type Props = {
  result: MosaicOutput;
  onAdjust: () => void;
  onRestart: () => void;
};

export default function ResultScreen({ result, onAdjust, onRestart }: Props) {
  const insets = useSafeAreaInsets();
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'share' | null>(null);

  const save = useCallback(async () => {
    setBusy('save');
    setStatus(null);
    const outcome = await saveImage(result.uri);
    setStatus(
      outcome === 'saved'
        ? savedMessage
        : outcome === 'denied'
          ? 'Photo library access is off, so the mosaic could not be saved.'
          : 'Could not save the mosaic.'
    );
    setBusy(null);
  }, [result.uri]);

  const share = useCallback(async () => {
    setBusy('share');
    setStatus(null);
    const ok = await shareImage(result.uri);
    if (!ok) setStatus('Sharing is not available on this device.');
    setBusy(null);
  }, [result.uri]);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Button label="Adjust" onPress={onAdjust} variant="ghost" style={styles.headerButton} />
        <Text style={typography.title}>Your mosaic</Text>
        <Button label="New" onPress={onRestart} variant="ghost" style={styles.headerButton} />
      </View>

      <ZoomableImage uri={result.uri} width={result.width} height={result.height} />

      <View style={[styles.footer, { paddingBottom: insets.bottom + space.lg }]}>
        <Text style={[typography.caption, styles.meta]}>
          {result.gridWidth} × {result.gridHeight} tiles · {result.width} × {result.height} px ·{' '}
          {result.tileCount} sources
        </Text>
        {status ? <Text style={[typography.caption, styles.status]}>{status}</Text> : null}

        <View style={styles.actions}>
          <Button
            label={saveVerb}
            onPress={() => void save()}
            busy={busy === 'save'}
            style={styles.action}
          />
          <Button
            label="Share"
            variant="primary"
            onPress={() => void share()}
            busy={busy === 'share'}
            style={styles.action}
          />
        </View>

        <Text style={[typography.caption, styles.hint]}>Pinch or double-tap to inspect the tiles.</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  headerButton: { minWidth: 84, paddingHorizontal: space.md },
  footer: { paddingHorizontal: space.xl, paddingTop: space.lg },
  meta: { textAlign: 'center' },
  status: { textAlign: 'center', color: colors.accent, marginTop: space.sm },
  actions: { flexDirection: 'row', gap: space.md, marginTop: space.md },
  action: { flex: 1 },
  hint: { textAlign: 'center', marginTop: space.md },
});
