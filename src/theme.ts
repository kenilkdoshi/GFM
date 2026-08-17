/**
 * Dark, camera-first palette. Chrome stays out of the way: near-black surfaces,
 * one cool accent for active state, white reserved for the shutter and primary
 * actions so there is never more than one obvious thing to tap.
 */
export const colors = {
  bg: '#0B0B0D',
  surface: '#16161A',
  surfaceHigh: '#212127',
  border: '#2A2A31',
  text: '#F2F2F5',
  textMuted: '#8A8A93',
  accent: '#5EC8FF',
  accentText: '#04121A',
  danger: '#FF6B6B',
  scrim: 'rgba(6,6,8,0.82)',
  shutter: '#FFFFFF',
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 18,
  pill: 999,
} as const;

/** Named `typography` rather than `type` so it never sits next to a
 *  `import { type Foo }` type-only specifier and confuse a reader. */
export const typography = {
  title: { fontSize: 20, fontWeight: '600' as const, color: colors.text },
  body: { fontSize: 15, fontWeight: '400' as const, color: colors.text },
  label: { fontSize: 13, fontWeight: '600' as const, color: colors.textMuted, letterSpacing: 0.4 },
  value: { fontSize: 13, fontWeight: '600' as const, color: colors.accent },
  caption: { fontSize: 12, fontWeight: '400' as const, color: colors.textMuted },
} as const;
