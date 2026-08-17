/**
 * Web Share API with files as the primary save path — on iOS it's the only
 * route that lands media in the Photos app rather than the Files app. Falls
 * back to a plain download link where share-with-files isn't supported.
 */

export type SaveOutcome = 'shared' | 'downloaded' | 'cancelled' | 'failed';

function extensionFor(mime: string): string {
  if (mime.includes('jpeg')) return 'jpg';
  if (mime.includes('mp4')) return 'mp4';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('gif')) return 'gif';
  return 'bin';
}

function download(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function saveOrShare(blob: Blob, baseName: string, shareTitle: string): Promise<SaveOutcome> {
  const filename = `${baseName}.${extensionFor(blob.type)}`;
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean;
    share?: (data: ShareData) => Promise<void>;
  };

  if (nav.share && nav.canShare) {
    try {
      const file = new File([blob], filename, { type: blob.type });
      if (nav.canShare({ files: [file] })) {
        await nav.share({ files: [file], title: shareTitle });
        return 'shared';
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
      // Fall through to download.
    }
  }

  try {
    download(blob, filename);
    return 'downloaded';
  } catch {
    return 'failed';
  }
}
