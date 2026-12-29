/** Keep native macOS Quit requests in the menu bar unless a real restart is required. */
export function shouldBackgroundMacQuit(options: {
  platform: string;
  explicitExit: boolean;
  restarting: boolean;
  installingUpdate: boolean;
  screenPermissionRestart?: boolean;
}): boolean {
  return (
    options.platform === 'darwin' &&
    !options.explicitExit &&
    !options.restarting &&
    !options.installingUpdate &&
    !options.screenPermissionRestart
  );
}
