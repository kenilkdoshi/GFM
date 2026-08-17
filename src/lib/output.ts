import * as MediaLibrary from 'expo-media-library';
import * as Sharing from 'expo-sharing';

export type SaveResult = 'saved' | 'denied' | 'failed';

/** Saves the mosaic to the device photo library. */
export async function saveImage(uri: string): Promise<SaveResult> {
  try {
    const existing = await MediaLibrary.getPermissionsAsync(true);
    let granted = existing.granted;
    if (!granted && existing.canAskAgain) {
      // `true` requests write-only access where the OS supports it, which is
      // all we need and the least intrusive prompt.
      granted = (await MediaLibrary.requestPermissionsAsync(true)).granted;
    }
    if (!granted) return 'denied';

    await MediaLibrary.saveToLibraryAsync(uri);
    return 'saved';
  } catch {
    return 'failed';
  }
}

/** Opens the native share sheet. */
export async function shareImage(uri: string): Promise<boolean> {
  try {
    if (!(await Sharing.isAvailableAsync())) return false;
    await Sharing.shareAsync(uri, {
      mimeType: 'image/jpeg',
      dialogTitle: 'Share your mosaic',
      UTI: 'public.jpeg',
    });
    return true;
  } catch {
    return false;
  }
}

/** Platform-appropriate wording, so the UI never has to branch on platform. */
export const saveVerb: string = 'Save';
export const savedMessage: string = 'Saved to your photos.';
