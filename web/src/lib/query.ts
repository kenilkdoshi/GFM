/**
 * QR attribution: the code on the table encodes `?event=<id>&booth=<id>`.
 * Captured once on load and kept in sessionStorage so it survives the visitor
 * navigating screen-to-screen (this is a state machine, not a router, but a
 * manual refresh mid-flow shouldn't drop attribution).
 */

const KEY = 'gfm.attribution.v1';

export type Attribution = { event: string; booth: string };

export function captureAttribution(): Attribution {
  const params = new URLSearchParams(window.location.search);
  const fromUrl = { event: params.get('event') ?? '', booth: params.get('booth') ?? '' };
  if (fromUrl.event || fromUrl.booth) {
    sessionStorage.setItem(KEY, JSON.stringify(fromUrl));
    return fromUrl;
  }
  try {
    const raw = sessionStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as Attribution;
  } catch {
    // fall through to empty
  }
  return { event: '', booth: '' };
}
