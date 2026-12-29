import { SCREEN_CAPTURE_PERMISSION_ERROR } from '../shared/errors';

type ScreenAccessStatus = 'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown';

const BLOCKED_STATUSES: ScreenAccessStatus[] = ['denied', 'restricted'];

export function macScreenCaptureFailureMessage(status: ScreenAccessStatus): string {
  return status === 'granted'
    ? 'Unable to capture a display. Check screen recording permissions and try again.'
    : SCREEN_CAPTURE_PERMISSION_ERROR;
}

export async function getScreenSources<T>(
  platform: string,
  getAccessStatus: () => ScreenAccessStatus,
  requestSources: () => Promise<T[]>,
): Promise<T[]> {
  if (platform !== 'darwin') return requestSources();

  if (BLOCKED_STATUSES.includes(getAccessStatus())) {
    throw new Error(SCREEN_CAPTURE_PERMISSION_ERROR);
  }

  let sources: T[];
  try {
    sources = await requestSources();
  } catch (error) {
    if (getAccessStatus() !== 'granted') throw new Error(SCREEN_CAPTURE_PERMISSION_ERROR);
    throw error;
  }

  const accessStatus = getAccessStatus();
  // A non-empty source list can arrive while TCC is unresolved; don't let each display-size
  // request trigger another permission prompt before macOS reports the grant.
  if (accessStatus !== 'granted' || sources.length === 0) {
    throw new Error(SCREEN_CAPTURE_PERMISSION_ERROR);
  }
  return sources;
}
