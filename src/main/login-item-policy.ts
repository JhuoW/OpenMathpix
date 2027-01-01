/** Linux uses its own XDG autostart integration; only packaged macOS/Windows use Electron's API. */
export function supportsNativeLoginItem(platform: string, isPackaged: boolean): boolean {
  return isPackaged && (platform === 'darwin' || platform === 'win32');
}

export function isLoginItemStart(
  platform: string,
  hasStartHiddenArg: boolean,
  wasOpenedAtLogin: boolean,
): boolean {
  // Windows sign-in entries pass our flag; macOS reports login launches through Electron instead.
  return hasStartHiddenArg || (platform === 'darwin' && wasOpenedAtLogin);
}

/** macOS reflects the user's OS-level choice; other platforms retain the app preference. */
export function syncedLoginAtLoginSetting(
  platform: string,
  savedSetting: boolean,
  isRegistered: boolean,
): boolean {
  return platform === 'darwin' ? isRegistered : savedSetting;
}

/** Keep the last known value if a native change fails and macOS cannot report its state. */
export function loginAtLoginAfterFailure(
  previousSetting: boolean,
  observedSetting?: boolean,
): boolean {
  return observedSetting ?? previousSetting;
}
