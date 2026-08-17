/**
 * Persistent cache of a tile set's average colours, so the (fixed) tile pack
 * is only colour-analysed once per browser rather than on every visit.
 *
 * Forked from the RN app's tileCache, which goes through AsyncStorage for
 * cross-platform parity. This app is web-only, so it talks to localStorage
 * directly rather than pulling in the AsyncStorage package.
 */

const PREFIX = 'gfm.tileLab.v1.';

const memory = new Map<string, Float32Array>();

function keyFor(sourceId: string, tileCount: number): string {
  return `${PREFIX}${sourceId}.${tileCount}`;
}

export async function readTileLab(sourceId: string, tileCount: number): Promise<Float32Array | null> {
  const key = keyFor(sourceId, tileCount);
  const hit = memory.get(key);
  if (hit) return hit;

  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as number[];
    if (!Array.isArray(parsed) || parsed.length !== tileCount * 3) return null;
    const lab = Float32Array.from(parsed);
    memory.set(key, lab);
    return lab;
  } catch {
    // Private-browsing storage limits, corrupt entries, etc. — never fatal.
    return null;
  }
}

export async function writeTileLab(sourceId: string, tileCount: number, lab: Float32Array): Promise<void> {
  const key = keyFor(sourceId, tileCount);
  memory.set(key, lab);
  try {
    // Two decimals is well inside CIELAB's just-noticeable difference and
    // roughly halves the stored size.
    const rounded = Array.from(lab, (v) => Math.round(v * 100) / 100);
    localStorage.setItem(key, JSON.stringify(rounded));
  } catch {
    // Storage full or unavailable: the in-memory copy still serves this session.
  }
}
