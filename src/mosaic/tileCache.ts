import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Persistent cache of a tile set's average colours, so a source set is only
 * analysed once — across app launches, not just within a session.
 *
 * AsyncStorage is backed by localStorage on web and by the native key-value
 * store elsewhere, so one implementation covers all three targets. Values are
 * small (3 floats per tile), so JSON is cheaper than any binary encoding
 * dance.
 */

const PREFIX = 'mosaic.tileLab.v1.';

const memory = new Map<string, Float32Array>();

function keyFor(sourceId: string, tileCount: number): string {
  // The count is part of the key so adding or removing images from a user
  // set can never match a stale entry.
  return `${PREFIX}${sourceId}.${tileCount}`;
}

export async function readTileLab(
  sourceId: string,
  tileCount: number
): Promise<Float32Array | null> {
  const key = keyFor(sourceId, tileCount);
  const hit = memory.get(key);
  if (hit) return hit;

  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as number[];
    if (!Array.isArray(parsed) || parsed.length !== tileCount * 3) return null;
    const lab = Float32Array.from(parsed);
    memory.set(key, lab);
    return lab;
  } catch {
    // A corrupt or unavailable cache is never fatal — just re-analyse.
    return null;
  }
}

export async function writeTileLab(
  sourceId: string,
  tileCount: number,
  lab: Float32Array
): Promise<void> {
  const key = keyFor(sourceId, tileCount);
  memory.set(key, lab);
  try {
    // Two decimals is well inside CIELAB's just-noticeable difference and
    // roughly halves the stored size.
    const rounded = Array.from(lab, (v) => Math.round(v * 100) / 100);
    await AsyncStorage.setItem(key, JSON.stringify(rounded));
  } catch {
    // Storage full or unavailable: the in-memory copy still serves this session.
  }
}

export async function clearTileLabCache(): Promise<void> {
  memory.clear();
  try {
    const keys = await AsyncStorage.getAllKeys();
    const ours = keys.filter((k) => k.startsWith(PREFIX));
    if (ours.length) await AsyncStorage.multiRemove(ours);
  } catch {
    // Best effort.
  }
}
