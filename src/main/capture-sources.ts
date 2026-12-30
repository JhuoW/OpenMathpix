import { desktopCapturer } from 'electron';
import type { Size } from 'electron';

let pendingSourceRequests = 0;

/** A timed-out request may still be running natively, so don't start another capture yet. */
export function hasPendingCaptureSourceRequests(): boolean {
  return pendingSourceRequests > 0;
}

/**
 * Bound the caller's wait and release it on cancellation. Electron's native request itself
 * cannot be cancelled, so keep it tracked until it settles to prevent overlapping retries.
 */
export async function waitForCaptureSources<T>(
  sources: Promise<T>,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<T | undefined> {
  // The native request has already started; count it even if cancellation happened before this wait.
  pendingSourceRequests += 1;
  void sources.then(
    () => {
      pendingSourceRequests -= 1;
    },
    () => {
      pendingSourceRequests -= 1;
    },
  );
  if (signal.aborted) return undefined;

  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const cancelled = new Promise<undefined>((resolve) => {
    onAbort = () => resolve(undefined);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  const timedOut = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), Math.max(0, timeoutMs));
  });
  try {
    return await Promise.race([sources, cancelled, timedOut]);
  } finally {
    if (timer) clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

export function requestCaptureSources(
  size: Size,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<Electron.DesktopCapturerSource[] | undefined> {
  // Electron exposes no cancellation handle; tracking lets startSnip reject overlapping retries.
  const sources = desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  return waitForCaptureSources(sources, timeoutMs, signal);
}
