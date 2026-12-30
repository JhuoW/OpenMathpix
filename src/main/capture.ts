import {
  BrowserWindow,
  screen,
  ipcMain,
  nativeImage,
  systemPreferences,
  type NativeImage,
} from 'electron';
import path from 'path';
import { IPC } from '../shared/types';
import type { AfterSnipAction, ScreenCapture, SnipSelection } from '../shared/types';
import {
  captureSizes,
  macSnipGeometry,
  nativeSize,
  normalizedCropBounds,
  overlayWindowOptions,
  sameDisplayLayout,
  sizeKey,
} from './capture-geometry';
import { matchCapturesToDisplays } from './display-marker';
import { missingDisplays } from './display-match';
import { afterSnipWindow, isOnScreen } from './snip-window';
import { getScreenSources, macScreenCaptureFailureMessage } from './capture-permission';
import { hasPendingCaptureSourceRequests, requestCaptureSources } from './capture-sources';

interface Overlay {
  window: BrowserWindow;
  capture: ScreenCapture;
  /** The lossless capture; the overlay only displays a faster JPEG copy. */
  image: NativeImage;
  ready: boolean;
}

export interface SnipOptions {
  /** Read when the snip finishes, so a settings change during selection applies. */
  afterSnip: () => AfterSnipAction;
  /** Settings → Snipping → "Don't dim the screen while snipping". */
  transparent?: boolean;
  /** Windows: the snip opens, but not on every display (see capture-mode.ts). */
  onMissingDisplays?: () => void;
  /** Clear the pending permission-restart state after a usable capture is available. */
  onScreenCaptureReady?: () => void;
}

/**
 * A newly shown window is black for its first few frames (about 0.1 s), until its content is on
 * screen. A dimmed overlay hides that well, but an undimmed one looks just like the screen, so
 * the black frames would be the only visible change. Such an overlay is shown fully transparent
 * and made opaque once it has painted. (setOpacity is a no-op on Linux.)
 */
const REVEAL_AFTER_FRAMES = 4;
const REVEAL_TIMEOUT_MS = 500;
// Release a stalled permission prompt; capture-sources keeps late native requests gated.
const CAPTURE_SOURCE_TIMEOUT_MS = 60_000;

async function revealWhenPainted(window: BrowserWindow): Promise<void> {
  const painted = window.webContents
    .executeJavaScript(
      `new Promise((done) => {
        let frames = 0;
        const next = () => (++frames >= ${REVEAL_AFTER_FRAMES} ? done(true) : requestAnimationFrame(next));
        requestAnimationFrame(next);
      })`,
    )
    .catch(() => undefined);
  await Promise.race([painted, new Promise((resolve) => setTimeout(resolve, REVEAL_TIMEOUT_MS))]);
  if (!window.isDestroyed()) window.setOpacity(1);
}

let snipInProgress = false;

export function isSnipInProgress(): boolean {
  return snipInProgress;
}

export async function startSnip(
  mainWindow: BrowserWindow,
  options: SnipOptions = { afterSnip: () => 'window' },
): Promise<void> {
  if (snipInProgress || mainWindow.isDestroyed()) return;
  // getSources cannot be cancelled natively; do not overlap a retry with a late prompt/request.
  if (hasPendingCaptureSourceRequests()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send(
      IPC.SNIP_ERROR,
      'A previous screen capture request is still pending. Finish or dismiss its system prompt, or restart OpenMathpix before trying again.',
    );
    return;
  }
  snipInProgress = true;
  // A snip started from the tray or hotkey must not pop up a window that was hidden.
  const wasOnScreen = isOnScreen({
    visible: mainWindow.isVisible(),
    minimized: mainWindow.isMinimized(),
  });

  // Each display has its own overlay and normalized coordinate space.
  const overlays = new Map<number, Overlay>();
  const revealWhenReady = options.transparent === true && process.platform === 'win32';
  const captureAbort = new AbortController();
  let finished = false;
  let readyTimer: ReturnType<typeof setTimeout> | undefined;

  function finish(imageBase64?: string): void {
    if (finished) return;
    finished = true;
    captureAbort.abort();
    clearTimeout(readyTimer);
    ipcMain.removeListener(IPC.OVERLAY_READY, onReady);
    ipcMain.removeListener(IPC.OVERLAY_SELECTION, onSelection);
    ipcMain.removeListener(IPC.OVERLAY_CANCEL, onCancel);
    screen.removeListener('display-added', onDisplayChanged);
    screen.removeListener('display-removed', onDisplayChanged);
    screen.removeListener('display-metrics-changed', onDisplayChanged);
    for (const { window } of overlays.values()) {
      if (!window.isDestroyed()) window.destroy();
    }
    overlays.clear();
    snipInProgress = false;
    if (mainWindow.isDestroyed()) return;
    const action = afterSnipWindow({
      wasOnScreen,
      captured: Boolean(imageBase64),
      afterSnip: options.afterSnip(),
    });
    if (action === 'focus') {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    } else if (action === 'show-inactive') {
      mainWindow.showInactive();
    }
    if (imageBase64) mainWindow.webContents.send(IPC.SNIP_CAPTURED, imageBase64);
  }

  function fail(error: unknown): void {
    if (finished) return;
    console.error('Snip failed:', error);
    finish();
    if (!mainWindow.isDestroyed()) {
      // Capture failures need the window: they usually require a permission change.
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      mainWindow.webContents.send(
        IPC.SNIP_ERROR,
        error instanceof Error ? error.message : 'Screen capture failed. Please try again.',
      );
    }
  }

  function onReady(event: Electron.IpcMainEvent): void {
    const overlay = overlays.get(event.sender.id);
    if (!overlay || finished) return;
    overlay.ready = true;
    if (![...overlays.values()].every((entry) => entry.ready)) return;
    clearTimeout(readyTimer);
    const activeDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    let focusedWindow: BrowserWindow | undefined;
    for (const entry of overlays.values()) {
      if (revealWhenReady) entry.window.setOpacity(0);
      entry.window.showInactive();
      if (revealWhenReady) void revealWhenPainted(entry.window);
      if (entry.capture.displayId === String(activeDisplay.id)) focusedWindow = entry.window;
    }
    (focusedWindow ?? overlay.window).focus();
  }

  function onSelection(event: Electron.IpcMainEvent, selection: SnipSelection): void {
    const overlay = overlays.get(event.sender.id);
    if (!overlay || !overlay.ready || finished) return;
    try {
      const croppedBase64 = cropNormalized(overlay.image, selection);
      if (!croppedBase64) {
        fail(new Error('Invalid or empty selection. Please select a larger area.'));
        return;
      }
      finish(croppedBase64);
    } catch (error) {
      fail(error);
    }
  }

  function onCancel(event: Electron.IpcMainEvent): void {
    if (overlays.has(event.sender.id)) finish();
  }

  function onDisplayChanged(): void {
    if (process.platform === 'darwin') {
      fail(new Error('The display layout changed during capture. Please try again.'));
    } else {
      // Preserve the existing Windows/Linux cancellation behavior without stale overlays.
      finish();
    }
  }

  try {
    // Subscribe before any async capture/permission wait so a topology change cannot stale
    // the display/source mapping. `finish` removes these listeners on every exit path.
    screen.on('display-added', onDisplayChanged);
    screen.on('display-removed', onDisplayChanged);
    screen.on('display-metrics-changed', onDisplayChanged);
    if (wasOnScreen) {
      mainWindow.hide();
      // Let the window disappear before the desktop is captured.
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (finished || mainWindow.isDestroyed()) {
      finish();
      return;
    }

    const displays = screen.getAllDisplays();
    if (finished) return;
    if (displays.length === 0) throw new Error('No display is available for screen capture.');
    // Capture each display at its own resolution (one request per distinct resolution).
    const sizes = captureSizes(displays);
    const getSources = (size: { width: number; height: number }) =>
      getScreenSources(
        process.platform,
        () => systemPreferences.getMediaAccessStatus('screen'),
        async () => {
          const sources = await requestCaptureSources(
            size,
            CAPTURE_SOURCE_TIMEOUT_MS,
            captureAbort.signal,
          );
          if (sources) return sources;
          throw new Error(
            captureAbort.signal.aborted
              ? 'Screen capture was cancelled.'
              : 'Screen capture took too long. Check the system permission prompt and try again.',
          );
        },
      );
    let capturesBySize: Map<string, Electron.DesktopCapturerSource[]>;
    if (process.platform === 'darwin') {
      const [firstSize, ...remainingSizes] = sizes;
      if (!firstSize) throw new Error('No display is available for screen capture.');
      // The first request may trigger macOS consent; do not race multiple permission prompts.
      const firstSources = await getSources(firstSize);
      if (finished) return;
      const remainingCaptures = await Promise.all(
        remainingSizes.map(async (size) => [sizeKey(size), await getSources(size)] as const),
      );
      if (finished) return;
      capturesBySize = new Map([[sizeKey(firstSize), firstSources], ...remainingCaptures]);
    } else {
      capturesBySize = new Map(
        await Promise.all(
          sizes.map(async (size) => [sizeKey(size), await getSources(size)] as const),
        ),
      );
    }
    if (finished) return;
    if (!sameDisplayLayout(displays, screen.getAllDisplays())) {
      // Some desktop capture backends can miss or delay their display-change event.
      onDisplayChanged();
      return;
    }
    // Windows only: without DirectX capture, Electron does not say which display a capture shows.
    const captures = [...capturesBySize.values()].flat();
    const captureIds =
      process.platform === 'win32'
        ? await matchCapturesToDisplays(displays, captures, captureAbort.signal)
        : undefined;
    if (finished) return;
    // The Windows marker matcher is asynchronous; recheck in case a display event was missed.
    if (!sameDisplayLayout(displays, screen.getAllDisplays())) {
      onDisplayChanged();
      return;
    }
    if (mainWindow.isDestroyed()) {
      finish();
      return;
    }

    // Register before loading/sending data so fast renderers cannot lose READY.
    ipcMain.on(IPC.OVERLAY_READY, onReady);
    ipcMain.on(IPC.OVERLAY_SELECTION, onSelection);
    ipcMain.on(IPC.OVERLAY_CANCEL, onCancel);

    for (const display of displays) {
      const sources = capturesBySize.get(sizeKey(nativeSize(display))) ?? [];
      const source =
        sources.find((s) => s.display_id === String(display.id)) ??
        sources.find((s) => s.id === captureIds?.get(display.id)) ??
        (displays.length === 1 && sources.length === 1 ? sources[0] : undefined);
      if (!source || source.thumbnail.isEmpty()) continue;
      let overlayBounds = display.bounds;
      let image = source.thumbnail;
      if (process.platform === 'darwin') {
        // Remove only the menu bar; full display bounds below keep the Dock in the snip.
        const geometry = macSnipGeometry(display, source.thumbnail.getSize());
        if (!geometry) {
          throw new Error('Could not determine the menu bar offset for screen capture.');
        }
        // Use matching window and image bounds so the Dock stays shaded and selectable.
        overlayBounds = geometry.overlayBounds;
        image = source.thumbnail.crop(geometry.imageCropBounds);
      }
      if (image.isEmpty()) {
        throw new Error('The usable display area capture is empty.');
      }
      const capture: ScreenCapture = {
        // JPEG encodes several times faster than PNG for a full display. It is only shown
        // behind the selection; the recognized region is cropped from the lossless image.
        dataUrl: `data:image/jpeg;base64,${image.toJPEG(92).toString('base64')}`,
        bounds: overlayBounds,
        displayId: String(display.id),
      };
      const window = new BrowserWindow({
        ...overlayWindowOptions(overlayBounds, process.platform),
        show: false,
        webPreferences: {
          preload: path.join(__dirname, '../preload/index.js'),
          nodeIntegration: false,
          contextIsolation: true,
        },
      });
      overlays.set(window.webContents.id, {
        window,
        capture,
        image,
        ready: false,
      });
      // Windows sizes a new window with the creating display's scale factor. Once the window
      // is on its own display, apply the bounds again so mixed-DPI displays are fully covered.
      if (process.platform === 'win32') window.setBounds(display.bounds);
      // The screen-saver level also keeps the overlay above fullscreen app windows.
      window.setAlwaysOnTop(true, 'screen-saver');
      window.on('closed', () => finish());
      window.webContents.on('render-process-gone', () => {
        fail(new Error('The capture window stopped responding. Please try again.'));
      });
    }
    if (overlays.size === 0) {
      // Empty thumbnails can signal backend failure too; only permission state justifies recovery guidance.
      throw new Error(
        process.platform === 'win32'
          ? 'Windows did not provide a screen capture. Try again, or press Win+Shift+S and paste it with Ctrl+V.'
          : process.platform === 'darwin'
            ? macScreenCaptureFailureMessage(systemPreferences.getMediaAccessStatus('screen'))
            : 'Unable to capture a display. Check screen recording permissions and try again.',
      );
    }
    if (process.platform === 'darwin' && overlays.size !== displays.length) {
      // Never present a Mac snip over only part of the desktop.
      throw new Error(
        'OpenMathpix could not capture every display. Check Screen Recording permissions and try again.',
      );
    }
    if (process.platform === 'darwin') options.onScreenCaptureReady?.();

    if (process.platform === 'win32' && missingDisplays(displays, captures).length > 0)
      options.onMissingDisplays?.();

    readyTimer = setTimeout(() => {
      fail(new Error('The capture window did not become ready. Please try again.'));
    }, 15000);

    await Promise.all(
      [...overlays.values()].map(async ({ window, capture }) => {
        if (process.env.ELECTRON_RENDERER_URL) {
          await window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/overlay.html`);
        } else {
          await window.loadFile(path.join(__dirname, '../renderer/overlay.html'));
        }
        if (finished || window.isDestroyed()) return;
        window.webContents.send(IPC.OVERLAY_SCREEN_DATA, [
          {
            ...capture,
            bounds: { ...capture.bounds, x: 0, y: 0 },
          },
        ]);
      }),
    );
  } catch (error) {
    fail(error);
  }
}

function cropNormalized(image: NativeImage, selection: SnipSelection): string | null {
  if (image.isEmpty()) return null;
  const bounds = normalizedCropBounds(selection, image.getSize());
  if (!bounds) return null;
  return image.crop(bounds).toPNG().toString('base64');
}

export function createThumbnail(base64: string): string {
  const image = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'));
  if (image.isEmpty()) throw new Error('The captured image is empty or invalid.');
  const size = image.getSize();
  if (size.width <= 200) return image.toJPEG(60).toString('base64');
  return image.resize({ width: 200 }).toJPEG(60).toString('base64');
}
