export function supportsNativeLoginItem(platform: string, isPackaged: boolean): boolean {
  return isPackaged && (platform === 'darwin' || platform === 'win32');
}
