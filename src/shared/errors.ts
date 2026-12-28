export const SCREEN_CAPTURE_PERMISSION_ERROR = 'SCREEN_CAPTURE_PERMISSION_ERROR';

export function isScreenCapturePermissionError(error: string): boolean {
  return (
    error
      .replace(/^Error invoking remote method '[^']+':\s*/, '')
      .replace(/^Error:\s*/, '')
      .trim() === SCREEN_CAPTURE_PERMISSION_ERROR
  );
}
