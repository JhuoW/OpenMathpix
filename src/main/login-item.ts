import { app } from 'electron';
import { autostartFile, launchTarget, setAutostart, syncAutostart } from './linux-desktop';
import {
  isLoginItemStart,
  supportsNativeLoginItem,
  syncedLoginAtLoginSetting,
} from './login-item-policy';
import { setLaunchAtLoginOverride, setSettings } from './store';

/** Passed by the sign-in entry: start hidden so the tray or menu-bar shortcut is ready. */
export const START_HIDDEN_ARG = '--start-hidden';

export function startedAtLogin(argv: readonly string[] = process.argv): boolean {
  const wasOpenedAtLogin =
    process.platform === 'darwin' && app.isReady() && app.getLoginItemSettings().wasOpenedAtLogin;
  return isLoginItemStart(process.platform, argv.includes(START_HIDDEN_ARG), wasOpenedAtLogin);
}

function loginItem() {
  // Electron's path/args/name options are Windows-only; macOS registers the app bundle itself.
  if (process.platform === 'darwin') return {};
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
export function setLaunchAtLogin(enabled: boolean): boolean {
  if (globalThis.__OPENMATHPIX_LINUX__ && process.platform === 'linux') {
    if (app.isPackaged) setAutostart(linuxAutostart(), enabled);
    return enabled;
  }
  if (!supported()) return process.platform !== 'darwin' && enabled;
  app.setLoginItemSettings({
    ...loginItem(),
    openAtLogin: enabled,
    // Electron's `enabled` flag controls Windows Startup approval, not macOS login items.
    ...(process.platform === 'win32' ? { enabled } : {}),
  });
  // Read back macOS state because ad-hoc, unnotarized builds may silently fail to register.
  return process.platform === 'darwin' ? app.getLoginItemSettings().openAtLogin : enabled;
}

/**
 * Mirror macOS Login Items instead of recreating an item disabled in System Settings.
 * Windows and Linux keep their existing startup-entry synchronization.
 */
export function syncLaunchAtLogin(enabled: boolean): boolean {
  if (globalThis.__OPENMATHPIX_LINUX__ && process.platform === 'linux') {
    if (app.isPackaged) syncAutostart(linuxAutostart(), enabled);
    return enabled;
  }
  if (!supported()) return enabled;
  if (process.platform === 'darwin') {
    // Do not re-register an item the user disabled in System Settings.
    const isRegistered = app.getLoginItemSettings().openAtLogin;
    const setting = syncedLoginAtLoginSetting(process.platform, enabled, isRegistered);
    if (setting !== enabled) {
      try {
        setSettings({ launchAtLogin: setting });
      } catch (error) {
        console.warn('Could not persist the macOS Login Items state:', error);
        setLaunchAtLoginOverride(setting);
      }
    }
    return setting;
  }
  const item = loginItem();
  const current = app.getLoginItemSettings({ path: item.path, args: item.args });
  if (enabled && !current.openAtLogin) setLaunchAtLogin(true);
  if (!enabled && current.openAtLogin) setLaunchAtLogin(false);
  return enabled;
}
