import { useCallback, useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';

import { colors, radius, space, typography } from '../theme';

type Props = {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
  format?: (value: number) => string;
};

/**
 * A slider built on PanResponder rather than a community component.
 *
 * PanResponder is part of React Native core and is implemented by
 * react-native-web, so one implementation behaves identically on iOS, Android
 * and in the browser — no native module, no per-platform styling drift.
 */
export default function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  disabled = false,
  onChange,
  format,
}: Props) {
  const trackRef = useRef<View>(null);
  // Window-space geometry of the track, refreshed on layout. Using page
  // coordinates avoids the Android quirk where locationX during a move is
  // reported relative to whichever child is under the finger.
  const geometry = useRef({ x: 0, width: 1 });

  const measure = useCallback(() => {
    trackRef.current?.measureInWindow((x, _y, width) => {
      geometry.current = { x, width: Math.max(1, width) };
    });
  }, []);

  const emit = useCallback(
    (pageX: number) => {
      const { x, width } = geometry.current;
      const ratio = Math.max(0, Math.min(1, (pageX - x) / width));
      const raw = min + ratio * (max - min);
      const stepped = Math.round(raw / step) * step;
      const clamped = Math.max(min, Math.min(max, stepped));
      // Float steps can produce 0.30000000000000004; round to the step's scale.
      const decimals = step < 1 ? Math.ceil(-Math.log10(step)) : 0;
      const next = Number(clamped.toFixed(decimals));
      if (next !== value) onChange(next);
    },
    [max, min, onChange, step, value]
  );

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabled,
        onMoveShouldSetPanResponder: () => !disabled,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (event: GestureResponderEvent) => {
          measure();
          emit(event.nativeEvent.pageX);
        },
        onPanResponderMove: (event: GestureResponderEvent) => {
          emit(event.nativeEvent.pageX);
        },
      }),
    [disabled, emit, measure]
  );

  const ratio = Math.max(0, Math.min(1, (value - min) / (max - min || 1)));
  const display = format ? format(value) : String(value);

  return (
    <View style={[styles.wrap, disabled && styles.disabled]}>
      <View style={styles.header}>
        <Text style={typography.label}>{label}</Text>
        <Text style={typography.value}>{display}</Text>
      </View>

      <View
        ref={trackRef}
        onLayout={measure}
        style={styles.hitArea}
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min, max, now: value, text: display }}
        {...responder.panHandlers}
      >
        <View style={styles.track} pointerEvents="none">
          <View style={[styles.fill, { width: `${ratio * 100}%` }]} />
        </View>
        <View
          pointerEvents="none"
          style={[styles.thumb, { left: `${ratio * 100}%` }]}
        />
      </View>
    </View>
  );
}

const THUMB = 22;

const styles = StyleSheet.create({
  wrap: { marginBottom: space.lg },
  disabled: { opacity: 0.4 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: space.sm,
  },
  // Generous vertical padding: the visible track is thin, but the touch
  // target needs to clear the 44pt minimum.
  hitArea: { paddingVertical: space.md, justifyContent: 'center' },
  track: {
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.border,
    overflow: 'hidden',
  },
  fill: { height: '100%', backgroundColor: colors.accent },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    marginLeft: -THUMB / 2,
    borderRadius: THUMB / 2,
    backgroundColor: colors.text,
    borderWidth: 2,
    borderColor: colors.bg,
  },
});
