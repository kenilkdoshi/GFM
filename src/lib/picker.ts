import * as ImagePicker from 'expo-image-picker';

import type { CapturedPhoto, TileSource } from '../mosaic/types';

/** Native image picking, via the system photo picker. */

export async function pickSourceImage(): Promise<CapturedPhoto | null> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) return null;

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 1,
    allowsMultipleSelection: false,
    exif: false,
  });
  if (result.canceled || !result.assets.length) return null;

  const asset = result.assets[0];
  return {
    uri: asset.uri,
    width: asset.width ?? 0,
    height: asset.height ?? 0,
  };
}

/**
 * Tile set from the user's library.
 *
 * iOS and Android have no user-facing notion of "a folder of images", so the
 * native equivalent of the web's folder picker is a multi-select. The cache id
 * is derived from the selection itself so re-picking the same images reuses
 * the analysis instead of redoing it.
 */
// `_directory` exists only so the signature matches the web implementation;
// there is nothing to browse on a native photo library.
export async function pickTileImages(_directory = false): Promise<TileSource | null> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) return null;

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    quality: 0.6,
    allowsMultipleSelection: true,
    selectionLimit: 0, // 0 = unlimited where the platform allows it
    exif: false,
  });
  if (result.canceled || !result.assets.length) return null;

  const uris = result.assets.map((a) => a.uri);
  return { kind: 'user', id: tileSetId(uris), uris };
}

/** Order-independent fingerprint of a selection, stable across sessions. */
export function tileSetId(uris: string[]): string {
  let hash = 2166136261;
  for (const uri of [...uris].sort()) {
    for (let i = 0; i < uri.length; i++) {
      hash ^= uri.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return `user-${(hash >>> 0).toString(36)}-${uris.length}`;
}

export const supportsFolderPick = false;
