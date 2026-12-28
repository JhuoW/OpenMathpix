import { app, desktopCapturer, screen } from 'electron';
import { translate } from '../shared/i18n';
import { missingDisplays } from './display-match';
import { showPopup } from './popup';
import { getSettings, rememberGdiCapture, usesGdiCapture } from './store';

/*
 * Windows can capture the screen through DirectX or through GDI. Chromium prefers DirectX, but on
 * some computers, e.g. laptops with two graphics adapters, that works for some of the monitors
 * only. Electron then offers no capture at all for the others: no overlay opens there.
 *
 * GDI reaches every monitor, but Chromium chooses once, when the app starts. So the first time a
 * monitor is left out, the app remembers to start with GDI from then on and offers the restart.
 */

/** A monitor that has just been connected may need a moment before DirectX can capture it. */
const RECHECK_DELAY_MS = 500;

let gdiActive = false;

/** Must run before the app is ready. */
export function applyCaptureMode(): void {
  gdiActive = process.platform === 'win32' && usesGdiCapture();
  if (gdiActive) app.commandLine.appendSwitch('disable-features', 'DirectXCapturer');
}

/** A snip found monitors that DirectX does not capture. Never delays the snip itself. */
export async function handleMissingDisplays(restart: () => void): Promise<void> {
  if (gdiActive) return; // A restart would not help.
  await new Promise((resolve) => setTimeout(resolve, RECHECK_DELAY_MS));
  // Without thumbnails this only lists the monitors; nothing is captured.
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 0, height: 0 },
  });
  const missing = missingDisplays(screen.getAllDisplays(), sources);
  if (missing.length === 0) return;
  rememberGdiCapture();

  // Explain it only to someone who is trying to snip on such a monitor.
  const { id } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  if (!missing.some((display) => display.id === id)) return;
  const { language } = getSettings();
  showPopup(
    {
      title: translate(language, 'Restart to snip on this screen'),
      body: translate(
        language,
        'The normal capture method does not work here. After one restart, every screen works.',
      ),
      hint: translate(language, 'Click to restart OpenMathpix now'),
      closeLabel: translate(language, 'Close'),
      kind: 'info',
      durationMs: 15_000,
      language,
    },
    restart,
  );
}
