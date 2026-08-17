import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Image,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';

import { colors, radius, space } from '../theme';

type Props = {
  uri: string;
  width: number;
  height: number;
  maxScale?: number;
};

/**
 * Pinch-to-zoom / pan viewer.
 *
 * Built on PanResponder + Animated from React Native core rather than
 * gesture-handler + reanimated: those add a Babel plugin, a worklets runtime
 * and new-architecture coupling, and this screen shows one static image.
 * Core APIs keep the web build honest too — react-native-web implements both.
 *
 * Desktop browsers have no pinch, so the zoom controls double as the primary
 * affordance there.
 */
export default function ZoomableImage({ uri, width, height, maxScale = 8 }: Props) {
  const [container, setContainer] = useState({ width: 0, height: 0 });

  const scale = useRef(new Animated.Value(1)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(0)).current;

  // Animated.Value has no synchronous reader, so the gesture maths tracks its
  // own copy of the current transform.
  const current = useRef({ scale: 1, x: 0, y: 0 });
  const gestureStart = useRef({ scale: 1, x: 0, y: 0, distance: 0, focalX: 0, focalY: 0 });
  const activeTouches = useRef(0);
  const lastTapAt = useRef(0);

  // The image is laid out "contain"; everything else is relative to that.
  const fitted = useMemo(() => {
    if (!container.width || !container.height || !width || !height) {
      return { width: 0, height: 0 };
    }
    const ratio = Math.min(container.width / width, container.height / height);
    return { width: width * ratio, height: height * ratio };
  }, [container, width, height]);

  /** Keeps the image from being flung entirely out of view. */
  const clampTranslation = useCallback(
    (x: number, y: number, s: number) => {
      const overflowX = Math.max(0, (fitted.width * s - container.width) / 2);
      const overflowY = Math.max(0, (fitted.height * s - container.height) / 2);
      return {
        x: Math.max(-overflowX, Math.min(overflowX, x)),
        y: Math.max(-overflowY, Math.min(overflowY, y)),
      };
    },
    [container, fitted]
  );

  const apply = useCallback(
    (s: number, x: number, y: number) => {
      const nextScale = Math.max(1, Math.min(maxScale, s));
      const clamped = clampTranslation(x, y, nextScale);
      current.current = { scale: nextScale, x: clamped.x, y: clamped.y };
      scale.setValue(nextScale);
      translateX.setValue(clamped.x);
      translateY.setValue(clamped.y);
    },
    [clampTranslation, maxScale, scale, translateX, translateY]
  );

  const animateTo = useCallback(
    (s: number, x: number, y: number) => {
      const nextScale = Math.max(1, Math.min(maxScale, s));
      const clamped = clampTranslation(x, y, nextScale);
      current.current = { scale: nextScale, x: clamped.x, y: clamped.y };
      const config = { duration: 180, useNativeDriver: false } as const;
      Animated.parallel([
        Animated.timing(scale, { toValue: nextScale, ...config }),
        Animated.timing(translateX, { toValue: clamped.x, ...config }),
        Animated.timing(translateY, { toValue: clamped.y, ...config }),
      ]).start();
    },
    [clampTranslation, maxScale, scale, translateX, translateY]
  );

  const reset = useCallback(() => animateTo(1, 0, 0), [animateTo]);

  /** Zooms about the centre — used by the on-screen buttons. */
  const zoomBy = useCallback(
    (factor: number) => {
      const next = current.current.scale * factor;
      const ratio = Math.max(1, Math.min(maxScale, next)) / current.current.scale;
      animateTo(next, current.current.x * ratio, current.current.y * ratio);
    },
    [animateTo, maxScale]
  );

  const rebaseline = useCallback((event: GestureResponderEvent) => {
    const touches = event.nativeEvent.touches;
    activeTouches.current = touches.length;
    gestureStart.current = {
      scale: current.current.scale,
      x: current.current.x,
      y: current.current.y,
      distance: 0,
      focalX: 0,
      focalY: 0,
    };
    if (touches.length >= 2) {
      const [a, b] = touches;
      const dx = a.pageX - b.pageX;
      const dy = a.pageY - b.pageY;
      gestureStart.current.distance = Math.hypot(dx, dy);
      gestureStart.current.focalX = (a.pageX + b.pageX) / 2;
      gestureStart.current.focalY = (a.pageY + b.pageY) / 2;
    }
  }, []);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: rebaseline,

        onPanResponderMove: (event, gesture) => {
          const touches = event.nativeEvent.touches;

          // Fingers added or lifted mid-gesture: restart from the current
          // transform so the image doesn't jump.
          if (touches.length !== activeTouches.current) {
            rebaseline(event);
            return;
          }

          if (touches.length >= 2) {
            const [a, b] = touches;
            const distance = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY);
            const start = gestureStart.current;
            if (!start.distance) return;

            const nextScale = start.scale * (distance / start.distance);
            // Track the midpoint so a two-finger drag pans as well as zooms.
            const focalX = (a.pageX + b.pageX) / 2;
            const focalY = (a.pageY + b.pageY) / 2;
            const growth = Math.max(1, Math.min(maxScale, nextScale)) / start.scale;

            apply(
              nextScale,
              start.x * growth + (focalX - start.focalX),
              start.y * growth + (focalY - start.focalY)
            );
          } else {
            const start = gestureStart.current;
            apply(start.scale, start.x + gesture.dx, start.y + gesture.dy);
          }
        },

        onPanResponderRelease: (_event, gesture) => {
          activeTouches.current = 0;
          if (Math.abs(gesture.dx) >= 6 || Math.abs(gesture.dy) >= 6) return;

          const now = Date.now();
          if (now - lastTapAt.current < 280) {
            lastTapAt.current = 0;
            // Double tap toggles between fit and a useful tile-inspection zoom.
            if (current.current.scale > 1.05) reset();
            else animateTo(3, 0, 0);
          } else {
            lastTapAt.current = now;
          }
        },
        onPanResponderTerminate: () => {
          activeTouches.current = 0;
        },
      }),
    [animateTo, apply, maxScale, rebaseline, reset]
  );

  const onLayout = (event: LayoutChangeEvent) => {
    const { width: w, height: h } = event.nativeEvent.layout;
    setContainer({ width: w, height: h });
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.viewport} onLayout={onLayout} {...responder.panHandlers}>
        {fitted.width > 0 ? (
          <Animated.View
            style={{
              width: fitted.width,
              height: fitted.height,
              transform: [{ translateX }, { translateY }, { scale }],
            }}
          >
            {/* fadeDuration 0 avoids an Android cross-fade on every re-render
                of an image that never actually changes. */}
            <Image source={{ uri }} style={styles.image} resizeMode="contain" fadeDuration={0} />
          </Animated.View>
        ) : null}
      </View>

      <View style={styles.controls}>
        <ZoomButton label="−" onPress={() => zoomBy(1 / 1.6)} accessibilityLabel="Zoom out" />
        <ZoomButton label="Fit" onPress={reset} wide accessibilityLabel="Reset zoom" />
        <ZoomButton label="+" onPress={() => zoomBy(1.6)} accessibilityLabel="Zoom in" />
      </View>
    </View>
  );
}

function ZoomButton({
  label,
  onPress,
  wide,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  wide?: boolean;
  accessibilityLabel: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.zoomButton, wide && styles.zoomButtonWide, pressed && { opacity: 0.6 }]}
    >
      <Text style={styles.zoomLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  viewport: {
    flex: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#000',
  },
  image: { width: '100%', height: '100%' },
  controls: {
    position: 'absolute',
    bottom: space.lg,
    alignSelf: 'center',
    flexDirection: 'row',
    gap: space.sm,
    backgroundColor: colors.scrim,
    borderRadius: radius.pill,
    padding: space.xs,
  },
  zoomButton: {
    width: 44,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  zoomButtonWide: { width: 56 },
  zoomLabel: { color: colors.text, fontSize: 16, fontWeight: '600' },
});
