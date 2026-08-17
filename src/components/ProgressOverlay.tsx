import { StyleSheet, Text, View } from 'react-native';

import { colors, radius, space, typography } from '../theme';
import type { MosaicProgress } from '../mosaic/types';
import { Button } from './Controls';

const PHASE_LABEL: Record<MosaicProgress['phase'], string> = {
  tiles: 'Loading tiles',
  analyze: 'Analysing colours',
  match: 'Matching tiles',
  render: 'Composing mosaic',
  encode: 'Finishing up',
};

/**
 * Weight of each phase in the overall bar. Matching dominates on a dense grid,
 * so a naive per-phase reset would make the bar look stuck; these weights are
 * roughly proportional to observed time.
 */
const PHASE_WEIGHT: Record<MosaicProgress['phase'], [start: number, span: number]> = {
  tiles: [0, 0.15],
  analyze: [0.15, 0.05],
  match: [0.2, 0.5],
  render: [0.7, 0.22],
  encode: [0.92, 0.08],
};

export default function ProgressOverlay({
  progress,
  onCancel,
}: {
  progress: MosaicProgress;
  onCancel: () => void;
}) {
  const [start, span] = PHASE_WEIGHT[progress.phase];
  const overall = Math.max(0, Math.min(1, start + span * progress.value));

  return (
    <View style={styles.overlay}>
      <View style={styles.card}>
        <Text style={typography.title}>{PHASE_LABEL[progress.phase]}</Text>
        <Text style={[typography.caption, styles.percent]}>{Math.round(overall * 100)}%</Text>

        <View style={styles.track}>
          <View style={[styles.fill, { width: `${overall * 100}%` }]} />
        </View>

        <Button label="Cancel" onPress={onCancel} variant="ghost" style={styles.cancel} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.scrim,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xl,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.xl,
  },
  percent: { marginTop: space.xs },
  track: {
    height: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.border,
    overflow: 'hidden',
    marginTop: space.lg,
  },
  fill: { height: '100%', backgroundColor: colors.accent },
  cancel: { marginTop: space.lg },
});
