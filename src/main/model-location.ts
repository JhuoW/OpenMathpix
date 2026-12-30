import { lstatSync, readlinkSync, realpathSync } from 'node:fs';
import path from 'node:path';

const OUTSIDE_INSTALLATION_ERROR =
  'Choose a model folder outside the OpenMathpix installation folder; a model inside it cannot be loaded because updates and uninstall remove that folder.';

/**
 * Resolve the nearest existing ancestor so imported symlinks and not-yet-created download
 * directories are compared by their eventual filesystem location.
 */
function canonicalPath(input: string): string {
  let current = path.resolve(input);
  const missingParts: string[] = [];
  while (true) {
    try {
      return path.resolve(realpathSync.native(current), ...missingParts);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
      try {
        // realpath also reports ENOENT for a dangling symlink; resolve its target before accepting
        // the missing suffix as a future directory.
        if (lstatSync(current).isSymbolicLink()) {
          const linkTarget = readlinkSync(current);
          const resolvedTarget = path.isAbsolute(linkTarget)
            ? linkTarget
            : path.resolve(path.dirname(current), linkTarget);
          return path.resolve(canonicalPath(resolvedTarget), ...missingParts);
        }
      } catch (linkError) {
        const linkCode = (linkError as NodeJS.ErrnoException)?.code;
        if (linkCode !== 'ENOENT' && linkCode !== 'ENOTDIR') throw linkError;
      }
      // Keep the unresolved suffix while walking up to the nearest existing ancestor.
      const parent = path.dirname(current);
      if (parent === current) throw error;
      missingParts.unshift(path.basename(current));
      current = parent;
    }
  }
}

/** Return the tree replaced by an update, rather than the directory containing the executable. */
export function appInstallationDirectory(platform: string, executablePath: string): string {
  const executableDirectory = path.dirname(path.resolve(executablePath));
  // macOS stores the executable two levels below the .app bundle that is replaced on updates.
  return platform === 'darwin'
    ? path.resolve(executableDirectory, '..', '..')
    : executableDirectory;
}

/** Reject packaged model paths that an app-bundle replacement would delete. */
export function assertModelOutsideAppInstallation(
  directory: string,
  isPackaged: boolean,
  platform: string,
  executablePath: string,
): void {
  if (!isModelOutsideAppInstallation(directory, isPackaged, platform, executablePath))
    throw new Error(OUTSIDE_INSTALLATION_ERROR);
}

export function isModelOutsideAppInstallation(
  directory: string,
  isPackaged: boolean,
  platform: string,
  executablePath: string,
): boolean {
  if (!isPackaged) return true;
  if (!path.isAbsolute(directory)) return false;
  return isModelOutsideInstallation(directory, appInstallationDirectory(platform, executablePath));
}

/** Deletion must fail closed if a saved model path cannot be canonicalized. */
export function checkModelPathForRemoval(
  directory: string,
  isPackaged: boolean,
  platform: string,
  executablePath: string,
): { safe: boolean; error?: unknown } {
  try {
    return { safe: isModelOutsideAppInstallation(directory, isPackaged, platform, executablePath) };
  } catch (error) {
    return { safe: false, error };
  }
}

/** Pick a deletion target only when its location can be proven to be outside the app bundle. */
export function modelRemovalPlan(
  savedPath: string | undefined,
  fallbackDirectory: string,
  isPackaged: boolean,
  platform: string,
  executablePath: string,
): { directory: string; removeFiles: boolean; error?: unknown } {
  const directory = savedPath || fallbackDirectory;
  const check = checkModelPathForRemoval(directory, isPackaged, platform, executablePath);
  if (!check.safe) return { directory: fallbackDirectory, removeFiles: false, error: check.error };
  return { directory, removeFiles: true };
}

/** Setup removes its installation tree during updates and uninstall, even when data is kept. */
export function assertModelOutsideInstallation(
  directory: string,
  installationDirectory: string,
): void {
  if (
    !path.isAbsolute(directory) ||
    !path.isAbsolute(installationDirectory) ||
    !isModelOutsideInstallation(directory, installationDirectory)
  )
    throw new Error(OUTSIDE_INSTALLATION_ERROR);
}

export function isModelOutsideInstallation(
  directory: string,
  installationDirectory: string,
): boolean {
  const target = canonicalPath(directory);
  const root = canonicalPath(installationDirectory);
  // Relative paths avoid unsafe string-prefix checks (for example, /App vs. /Application).
  const difference = path.relative(root, target);
  return (
    !!difference &&
    (path.isAbsolute(difference) || difference === '..' || difference.startsWith(`..${path.sep}`))
  );
}
