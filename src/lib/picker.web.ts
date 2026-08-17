import type { CapturedPhoto, TileSource } from '../mosaic/types';

/** Web image picking, via a hidden file input. */

function openFileDialog(options: {
  multiple?: boolean;
  directory?: boolean;
}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = !!options.multiple || !!options.directory;
    if (options.directory) {
      // Non-standard but supported in Chromium and Safari; harmless elsewhere,
      // where it degrades to an ordinary multi-file picker.
      input.setAttribute('webkitdirectory', '');
      input.setAttribute('directory', '');
    }
    input.style.position = 'fixed';
    input.style.left = '-9999px';

    let settled = false;
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      window.removeEventListener('focus', onFocus);
      resolve(files);
    };

    // There is no cancel event on file inputs; a focus return with no change
    // is the conventional stand-in.
    const onFocus = () => setTimeout(() => finish([]), 500);

    input.onchange = () => {
      const files = Array.from(input.files ?? []).filter((f) => f.type.startsWith('image/'));
      settled = true;
      input.remove();
      window.removeEventListener('focus', onFocus);
      resolve(files);
    };

    document.body.appendChild(input);
    window.addEventListener('focus', onFocus, { once: true });
    input.click();
  });
}

function measure(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => resolve({ width: 0, height: 0 });
    img.src = url;
  });
}

export async function pickSourceImage(): Promise<CapturedPhoto | null> {
  const files = await openFileDialog({ multiple: false });
  if (!files.length) return null;
  const uri = URL.createObjectURL(files[0]);
  const { width, height } = await measure(uri);
  return { uri, width, height };
}

export async function pickTileImages(directory = false): Promise<TileSource | null> {
  const files = await openFileDialog({ multiple: true, directory });
  if (!files.length) return null;
  const uris = files.map((f) => URL.createObjectURL(f));
  return { kind: 'user', id: tileSetId(files.map((f) => `${f.name}:${f.size}`)), uris };
}

/**
 * Order-independent fingerprint of a selection. On web the object URLs are
 * regenerated every session, so the id is built from name + size instead —
 * that way re-picking the same folder still hits the tile-average cache.
 */
export function tileSetId(keys: string[]): string {
  let hash = 2166136261;
  for (const key of [...keys].sort()) {
    for (let i = 0; i < key.length; i++) {
      hash ^= key.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  }
  return `user-${(hash >>> 0).toString(36)}-${keys.length}`;
}

export const supportsFolderPick =
  typeof document !== 'undefined' && 'webkitdirectory' in document.createElement('input');
