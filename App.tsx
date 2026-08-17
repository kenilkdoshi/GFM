import { StatusBar } from 'expo-status-bar';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import CaptureScreen from './src/screens/CaptureScreen';
import ConfigureScreen, { DEFAULT_SETTINGS } from './src/screens/ConfigureScreen';
import ResultScreen from './src/screens/ResultScreen';
import type { CapturedPhoto, MosaicOutput, MosaicSettings } from './src/mosaic/types';
import { colors } from './src/theme';

/**
 * Three screens with one linear path between them, so a state machine is a
 * better fit than a router: no URLs to design, no deep links to honour, and
 * nothing to configure differently per platform.
 */
type Route =
  | { name: 'capture' }
  | { name: 'configure'; photo: CapturedPhoto }
  | { name: 'result'; photo: CapturedPhoto; result: MosaicOutput; settings: MosaicSettings };

export default function App() {
  const [route, setRoute] = useState<Route>({ name: 'capture' });
  // Remembered across runs so "Adjust" reopens the settings you last used.
  const [settings, setSettings] = useState<MosaicSettings>(DEFAULT_SETTINGS);

  const onCaptured = useCallback((photo: CapturedPhoto) => {
    setRoute({ name: 'configure', photo });
  }, []);

  const onComplete = useCallback((result: MosaicOutput, used: MosaicSettings) => {
    setSettings(used);
    setRoute((current) =>
      current.name === 'configure'
        ? { name: 'result', photo: current.photo, result, settings: used }
        : current
    );
  }, []);

  const restart = useCallback(() => setRoute({ name: 'capture' }), []);

  return (
    <SafeAreaProvider>
      <View style={styles.root}>
        <StatusBar style="light" />

        {route.name === 'capture' ? <CaptureScreen onCaptured={onCaptured} /> : null}

        {route.name === 'configure' ? (
          <ConfigureScreen
            photo={route.photo}
            initialSettings={settings}
            onBack={restart}
            onComplete={onComplete}
          />
        ) : null}

        {route.name === 'result' ? (
          <ResultScreen
            result={route.result}
            onAdjust={() =>
              setRoute((current) =>
                current.name === 'result'
                  ? { name: 'configure', photo: current.photo }
                  : current
              )
            }
            onRestart={restart}
          />
        ) : null}
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
});
