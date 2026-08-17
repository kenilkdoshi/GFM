export type SaveResult = 'saved' | 'denied' | 'failed';

function filename(): string {
  return `mosaic-${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`;
}

/** Downloads the mosaic through an anchor click. */
export async function saveImage(uri: string): Promise<SaveResult> {
  try {
    const link = document.createElement('a');
    link.href = uri;
    link.download = filename();
    document.body.appendChild(link);
    link.click();
    link.remove();
    return 'saved';
  } catch {
    return 'failed';
  }
}

/**
 * Web Share Level 2 where available (mobile Safari and Chrome), otherwise a
 * download, which is the closest thing a desktop browser offers.
 */
export async function shareImage(uri: string): Promise<boolean> {
  try {
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
      share?: (data: ShareData) => Promise<void>;
    };
    if (nav.share && nav.canShare) {
      const blob = await (await fetch(uri)).blob();
      const file = new File([blob], filename(), { type: 'image/jpeg' });
      if (nav.canShare({ files: [file] })) {
        await nav.share({ files: [file], title: 'My mosaic' });
        return true;
      }
    }
  } catch {
    // User dismissed the sheet, or sharing files isn't supported here.
    return false;
  }
  await saveImage(uri);
  return true;
}

/** Platform-appropriate wording, so the UI never has to branch on platform. */
export const saveVerb: string = 'Download';
export const savedMessage: string = 'Downloaded.';
