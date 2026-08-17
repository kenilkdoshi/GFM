import { useCallback, useMemo, useState } from 'react';
import { Image, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, Field, Segmented } from '../components/Controls';
import ProgressOverlay from '../components/ProgressOverlay';
import Slider from '../components/Slider';
import { pickTileImages, supportsFolderPick } from '../lib/picker';
import { generateMosaic } from '../mosaic/engine';
import {
  BUNDLED_TILE_COUNT,
  BUNDLED_TILE_SOURCE_ID,
} from '../mosaic/proceduralTiles';
import {
  CancelledError,
  MAX_GRID,
  MAX_OUTPUT_PX,
  MIN_GRID,
  gridDimensions,
  outputDimensions,
  type CancelToken,
  type CapturedPhoto,
  type MosaicOutput,
  type MosaicProgress,
  type MosaicSettings,
  type RepetitionMode,
  type TileSource,
} from '../mosaic/types';
import { colors, radius, space, typography } from '../theme';

type Props = {
  photo: CapturedPhoto;
  initialSettings?: MosaicSettings;
  onBack: () => void;
  onComplete: (result: MosaicOutput, settings: MosaicSettings) => void;
};

const BUNDLED: TileSource = {
  kind: 'bundled',
  id: BUNDLED_TILE_SOURCE_ID,
  count: BUNDLED_TILE_COUNT,
};

export const DEFAULT_SETTINGS: MosaicSettings = {
  gridWidth: 60,
  blend: 0.35,
  tileSource: BUNDLED,
  repetition: 'reduce',
  maxOutput: 2048,
};

export default function ConfigureScreen({ photo, initialSettings, onBack, onComplete }: Props) {
  const insets = useSafeAreaInsets();
  const [settings, setSettings] = useState<MosaicSettings>(initialSettings ?? DEFAULT_SETTINGS);
  const [progress, setProgress] = useState<MosaicProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<CancelToken | null>(null);

  const patch = useCallback(
    (next: Partial<MosaicSettings>) => setSettings((s) => ({ ...s, ...next })),
    []
  );

  const geometry = useMemo(() => {
    const { gridW, gridH } = gridDimensions(photo, settings.gridWidth);
    const { outW, outH, cell } = outputDimensions(gridW, gridH, settings.maxOutput);
    return { gridW, gridH, outW, outH, cell };
  }, [photo, settings.gridWidth, settings.maxOutput]);

  const usingCustomTiles = settings.tileSource.kind === 'user';

  const chooseTiles = useCallback(
    async (directory: boolean) => {
      setError(null);
      const source = await pickTileImages(directory);
      if (!source) return;
      if (source.kind === 'user' && source.uris.length < 8) {
        setError('Pick at least 8 images — a mosaic needs a range of colours to draw from.');
        return;
      }
      patch({ tileSource: source });
    },
    [patch]
  );

  const generate = useCallback(async () => {
    const cancelToken: CancelToken = { cancelled: false };
    setToken(cancelToken);
    setError(null);
    setProgress({ phase: 'tiles', value: 0 });
    try {
      const result = await generateMosaic({
        source: photo,
        settings,
        token: cancelToken,
        onProgress: setProgress,
      });
      if (!cancelToken.cancelled) onComplete(result, settings);
    } catch (err) {
      if (!(err instanceof CancelledError)) {
        setError(err instanceof Error ? err.message : 'Something went wrong building the mosaic.');
      }
    } finally {
      setProgress(null);
      setToken(null);
    }
  }, [onComplete, photo, settings]);

  const cancel = useCallback(() => {
    if (token) token.cancelled = true;
  }, [token]);

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Button label="Retake" onPress={onBack} variant="ghost" style={styles.headerButton} />
        <Text style={typography.title}>Settings</Text>
        <View style={styles.headerButton} />
      </View>

      <View style={styles.preview}>
        <Image source={{ uri: photo.uri }} style={styles.previewImage} resizeMode="contain" />
      </View>

      <ScrollView
        style={styles.panel}
        contentContainerStyle={[styles.panelContent, { paddingBottom: insets.bottom + space.xl }]}
        showsVerticalScrollIndicator={false}
      >
        <Slider
          label="Grid density"
          value={settings.gridWidth}
          min={MIN_GRID}
          max={MAX_GRID}
          step={1}
          onChange={(v) => patch({ gridWidth: v })}
          format={(v) => `${v} × ${gridDimensions(photo, v).gridH} tiles`}
        />

        <Slider
          label="Colour blend"
          value={Math.round(settings.blend * 100)}
          min={0}
          max={100}
          step={1}
          onChange={(v) => patch({ blend: v / 100 })}
          format={(v) => `${v}%`}
        />

        <Field label="Tile source">
          <Segmented
            value={usingCustomTiles ? 'user' : 'bundled'}
            options={[
              { value: 'bundled', label: `Built-in (${BUNDLED_TILE_COUNT})` },
              { value: 'user', label: 'My photos' },
            ]}
            onChange={(value) => {
              if (value === 'bundled') patch({ tileSource: BUNDLED });
              else void chooseTiles(false);
            }}
          />
          {usingCustomTiles ? (
            <View style={styles.tileActions}>
              <Text style={[typography.caption, styles.tileCount]}>
                {(settings.tileSource as { uris: string[] }).uris.length} images selected
              </Text>
              <View style={styles.tileButtons}>
                <Button
                  label="Change"
                  onPress={() => void chooseTiles(false)}
                  style={styles.tileButton}
                />
                {supportsFolderPick ? (
                  <Button
                    label="Folder"
                    onPress={() => void chooseTiles(true)}
                    style={styles.tileButton}
                  />
                ) : null}
              </View>
            </View>
          ) : null}
        </Field>

        <Segmented<RepetitionMode>
          label="Tile repetition"
          value={settings.repetition}
          options={[
            { value: 'allow', label: 'Allow' },
            { value: 'reduce', label: 'Reduce' },
            { value: 'avoid', label: 'Avoid' },
          ]}
          onChange={(value) => patch({ repetition: value })}
        />

        <Segmented
          label="Output size"
          value={String(settings.maxOutput)}
          options={[
            { value: '1024', label: '1024' },
            { value: '2048', label: '2048' },
            { value: String(MAX_OUTPUT_PX), label: '4096' },
          ]}
          onChange={(value) => patch({ maxOutput: Number(value) })}
        />

        <Text style={[typography.caption, styles.summary]}>
          {geometry.gridW * geometry.gridH} cells · {geometry.outW} × {geometry.outH} px ·{' '}
          {geometry.cell} px per tile
        </Text>

        {settings.maxOutput === MAX_OUTPUT_PX && Platform.OS !== 'web' ? (
          <Text style={[typography.caption, styles.warning]}>
            4096 px needs a lot of memory. If generation fails, try 2048.
          </Text>
        ) : null}

        {error ? <Text style={[typography.caption, styles.error]}>{error}</Text> : null}

        <Button
          label="Create mosaic"
          variant="primary"
          onPress={() => void generate()}
          style={styles.cta}
        />
      </ScrollView>

      {progress ? <ProgressOverlay progress={progress} onCancel={cancel} /> : null}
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
  headerButton: { minWidth: 92, paddingHorizontal: space.md },

  preview: {
    height: '32%',
    minHeight: 160,
    marginHorizontal: space.lg,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: '#000',
  },
  previewImage: { width: '100%', height: '100%' },

  panel: { flex: 1, marginTop: space.lg },
  panelContent: { paddingHorizontal: space.xl },

  tileActions: { marginTop: space.md },
  tileCount: { marginBottom: space.sm },
  tileButtons: { flexDirection: 'row', gap: space.sm },
  tileButton: { flex: 1, paddingHorizontal: space.md },

  summary: { marginTop: space.xs, color: colors.textMuted },
  warning: { marginTop: space.sm, color: colors.textMuted },
  error: { marginTop: space.md, color: colors.danger },
  cta: { marginTop: space.xl },
});
