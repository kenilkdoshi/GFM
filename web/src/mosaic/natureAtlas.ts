/**
 * Loader for the curated nature tile pack.
 *
 * The pack ships as one sprite sheet (`/tiles/nature-atlas.jpg`) plus a tiny
 * manifest (`/tiles/nature-atlas.json`) describing how it's cut into tiles —
 * one HTTP request for the image instead of hundreds, and one thing for the
 * service worker to precache.
 *
 * Manifest shape:
 *   { "version": 1, "tileSize": 64, "columns": 20, "count": 300 }
 * Tiles are packed left-to-right, top-to-bottom in a `columns`-wide grid;
 * `count` may be less than `columns * rows` if the last row is partial.
 *
 * No atlas has been supplied yet (see web/public/tiles/README.md) — until an
 * operator drops one in, `loadNatureAtlas` 404s and the caller falls back to
 * the bundled procedural placeholder set, so the app runs end-to-end either way.
 */

export type AtlasManifest = {
  version: number;
  tileSize: number;
  columns: number;
  count: number;
};

export type NatureAtlas = {
  id: string;
  images: ImageBitmap[];
};

let cached: Promise<NatureAtlas | null> | null = null;

async function fetchManifest(): Promise<AtlasManifest | null> {
  try {
    const res = await fetch('/tiles/nature-atlas.json', { cache: 'force-cache' });
    if (!res.ok) return null;
    const json = (await res.json()) as AtlasManifest;
    if (!json.tileSize || !json.columns || !json.count) return null;
    return json;
  } catch {
    return null;
  }
}

export function loadNatureAtlas(): Promise<NatureAtlas | null> {
  if (!cached) cached = loadUncached();
  return cached;
}

async function loadUncached(): Promise<NatureAtlas | null> {
  const manifest = await fetchManifest();
  if (!manifest) return null;

  try {
    const res = await fetch('/tiles/nature-atlas.jpg', { cache: 'force-cache' });
    if (!res.ok) return null;
    const sheet = await createImageBitmap(await res.blob());

    const { tileSize, columns, count } = manifest;
    const images: ImageBitmap[] = [];
    for (let i = 0; i < count; i++) {
      const col = i % columns;
      const row = (i / columns) | 0;
      images.push(
        await createImageBitmap(sheet, col * tileSize, row * tileSize, tileSize, tileSize)
      );
    }
    return { id: `nature-atlas-v${manifest.version}-${count}-${tileSize}`, images };
  } catch {
    return null;
  }
}
