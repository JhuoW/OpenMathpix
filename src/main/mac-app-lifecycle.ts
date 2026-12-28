/** Keep native macOS Quit requests in the menu bar; only explicit Exit or maintenance quits terminate. */
export function shouldBackgroundMacQuit(options: {
  platform: string;
  explicitExit: boolean;
  restarting: boolean;
  installingUpdate: boolean;
}): boolean {
  return (
    options.platform === 'darwin' &&
    !options.explicitExit &&
    !options.restarting &&
    !options.installingUpdate
  );
}
