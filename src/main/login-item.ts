import { app } from 'electron';
import { autostartFile, launchTarget, setAutostart, syncAutostart } from './linux-desktop';
import { supportsNativeLoginItem } from './login-item-policy';

/** Passed by the sign-in entry: start hidden so the tray or menu-bar shortcut is ready. */
export const START_HIDDEN_ARG = '--start-hidden';

export function startedAtLogin(argv: readonly string[] = process.argv): boolean {
  return argv.includes(START_HIDDEN_ARG);
}

function loginItem() {
  // A portable build runs from a temporary folder; register the file the user started.
  const path = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath;
  return { path, args: [START_HIDDEN_ARG], name: app.getName() };
}

/** Development builds have no stable installed path and must never register themselves. */
const supported = () => supportsNativeLoginItem(process.platform, app.isPackaged);

/** Linux: the XDG autostart entry of this user (see linux-desktop.ts). */
function linuxAutostart() {
  return {
    file: autostartFile(process.env, app.getPath('home')),
    target: launchTarget(process.env, process.execPath),
    startHiddenArg: START_HIDDEN_ARG,
  };
}

/**
 * Apply an explicit choice from Settings. Turning it on also re-enables an entry the user
 * disabled in the operating system's startup controls, since they have just asked for it.
 */
export function setLaunchAtLogin(enabled: boolean): void {
  if (globalThis.__OPENMATHPIX_LINUX__ && process.platform === 'linux') {
    if (app.isPackaged) setAutostart(linuxAutostart(), enabled);
    return;
  }
  if (!supported()) return;
  app.setLoginItemSettings({
    ...loginItem(),
    openAtLogin: enabled,
    // Electron's `enabled` flag controls Windows Startup approval, not macOS login items.
    ...(process.platform === 'win32' ? { enabled } : {}),
  });
}

/**
 * At startup, create the entry when it is missing (first run, or the app moved) without
 * touching an existing one, so choices made in operating-system startup settings are respected.
 */
export function syncLaunchAtLogin(enabled: boolean): void {
  if (globalThis.__OPENMATHPIX_LINUX__ && process.platform === 'linux') {
    if (app.isPackaged) syncAutostart(linuxAutostart(), enabled);
    return;
  }
  if (!supported()) return;
  const item = loginItem();
  const current = app.getLoginItemSettings({ path: item.path, args: item.args });
  if (enabled && !current.openAtLogin) setLaunchAtLogin(true);
  if (!enabled && current.openAtLogin) setLaunchAtLogin(false);
}
