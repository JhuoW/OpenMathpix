import fs from 'node:fs';
import path from 'node:path';
import type { Language } from '../shared/types';

/*
 * Linux desktop integration, compiled into Linux builds only.
 *
 * electron.vite.config.ts replaces `globalThis.__OPENMATHPIX_LINUX__` with `true` when building
 * on (or for) Linux and with `false` otherwise. Every Linux addition elsewhere is a statement
 *
 *     if (globalThis.__OPENMATHPIX_LINUX__ && process.platform === 'linux') { ... }
 *
 * which a Windows build turns into `if (false && ...)` and deletes, together with this module:
 * the Windows app stays byte-for-byte what it was. Never change shared expressions for Linux.
 * Unit tests are compiled without the replacement (the value is undefined, so false); they
 * test these helpers directly. A Linux build still checks the running platform.
 */
declare global {
  var __OPENMATHPIX_LINUX__: boolean | undefined;
}

// ---------------------------------------------------------------------------------------
// Command-line actions. Desktops differ in what an application may do globally (Wayland
// sessions, for example, do not let apps grab a key or capture the screen on their own), so
// a system keyboard shortcut can run `openmathpix --snip` instead. A running copy receives it
// through the single-instance event; a new copy acts on it once its window has loaded.
// ---------------------------------------------------------------------------------------

export type LinuxCommand = 'snip' | 'recognize-clipboard';

export function linuxCommand(argv: readonly string[]): LinuxCommand | undefined {
  if (argv.includes('--snip')) return 'snip';
  if (argv.includes('--recognize-clipboard')) return 'recognize-clipboard';
  return undefined;
}

// ---------------------------------------------------------------------------------------
// Interface language. Windows takes it from the installer's first page; Linux packages have
// no such page, so the first start follows the desktop's preferred languages once.
// ---------------------------------------------------------------------------------------

/** The first preferred language OpenMathpix has a translation for (any Chinese locale reads Simplified Chinese). */
export function languageForLocales(locales: readonly string[]): Language {
  for (const locale of locales) {
    const tag = locale.trim().toLowerCase();
    if (/^zh(?:[-_]|$)/.test(tag)) return 'zh-CN';
    if (/^en(?:[-_]|$)/.test(tag)) return 'en';
  }
  return 'en';
}

// ---------------------------------------------------------------------------------------
// Start at sign-in: an XDG autostart entry, the Linux counterpart of the Windows Run key.
// https://specifications.freedesktop.org/autostart-spec/latest/
// ---------------------------------------------------------------------------------------

export const AUTOSTART_FILE_NAME = 'openmathpix.desktop';

export function autostartFile(env: NodeJS.ProcessEnv, home: string): string {
  const configured = env.XDG_CONFIG_HOME;
  const config =
    configured && path.isAbsolute(configured) ? configured : path.join(home, '.config');
  return path.join(config, 'autostart', AUTOSTART_FILE_NAME);
}

/** What to start at sign-in: the AppImage file itself (its mounted copy moves every run), else this executable. */
export function launchTarget(env: NodeJS.ProcessEnv, execPath: string): string {
  return env.APPIMAGE || execPath;
}

const RESERVED = /[\s"'\\><~|&;$*?#()`]/;

/** One argument of a desktop entry's Exec key, quoted and escaped as the specification requires. */
export function desktopExecArgument(argument: string): string {
  if (/[\r\n\0]/.test(argument))
    throw new Error('A desktop entry argument cannot contain a line break.');
  let value = argument.replace(/%/g, '%%');
  if (RESERVED.test(value)) value = `"${value.replace(/["`$\\]/g, '\\$&')}"`;
  // Exec is also a string value, whose own escape sequence for a backslash is \\.
  return value.replace(/\\/g, '\\\\');
}

export function autostartExecLine(target: string, startHiddenArg: string): string {
  return `Exec=${desktopExecArgument(target)} ${startHiddenArg}`;
}

export function autostartEntry(target: string, startHiddenArg: string): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=OpenMathpix',
    'Comment=Snip any formula on screen and get LaTeX',
    autostartExecLine(target, startHiddenArg),
    'Icon=openmathpix',
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

/**
 * The entry after a startup check: unchanged when it already starts this copy, the Exec line
 * updated when the app moved (keeping keys the desktop added, such as Hidden=true when the user
 * turned it off in Startup Applications), or a new entry when there was none.
 */
export function syncedAutostartEntry(
  existing: string | undefined,
  target: string,
  startHiddenArg: string,
): string {
  const exec = autostartExecLine(target, startHiddenArg);
  if (existing === undefined) return autostartEntry(target, startHiddenArg);
  if (existing.split(/\r?\n/).includes(exec)) return existing;
  if (/^Exec=.*$/m.test(existing)) return existing.replace(/^Exec=.*$/m, exec);
  return autostartEntry(target, startHiddenArg);
}

export interface AutostartLocation {
  file: string;
  target: string;
  startHiddenArg: string;
}

function readIfPresent(file: string): string | undefined {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

/** An explicit choice in Settings: on writes a fresh entry (re-enabling it), off removes it. */
export function setAutostart(location: AutostartLocation, enabled: boolean): void {
  if (!enabled) {
    fs.rmSync(location.file, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(location.file), { recursive: true });
  fs.writeFileSync(location.file, autostartEntry(location.target, location.startHiddenArg));
}

/** At startup: create a missing entry or follow a moved app, without undoing the user's own changes. */
export function syncAutostart(location: AutostartLocation, enabled: boolean): void {
  const existing = readIfPresent(location.file);
  if (!enabled) {
    if (existing !== undefined) fs.rmSync(location.file, { force: true });
    return;
  }
  const next = syncedAutostartEntry(existing, location.target, location.startHiddenArg);
  if (next === existing) return;
  fs.mkdirSync(path.dirname(location.file), { recursive: true });
  fs.writeFileSync(location.file, next);
}

// ---------------------------------------------------------------------------------------
// Screen capture. Chromium may leave a capture's display_id empty on Linux: on X11 without
// RandR monitor ids, or for the one stream chosen in a Wayland screen-sharing dialog. The snip
// code (capture.ts, shared with Windows) matches captures to displays by that id, so Linux
// wraps desktopCapturer.getSources to fill it in before the snip code sees the captures.
// ---------------------------------------------------------------------------------------

export function withDisplayIds<Options, Source extends { display_id: string }>(
  getSources: (options: Options) => Promise<Source[]>,
  displays: () => readonly { id: number }[],
  pointerDisplayId: () => number,
): (options: Options) => Promise<Source[]> {
  return async (options) => {
    const sources = await getSources(options);
    assignDisplayIds(displays(), sources, pointerDisplayId());
    return sources;
  };
}

export function assignDisplayIds(
  displays: readonly { id: number }[],
  sources: readonly { display_id: string }[],
  pointerDisplayId: number,
): void {
  if (sources.length === 0 || sources.some((source) => source.display_id)) return;
  const writable = sources as { display_id: string }[];
  if (sources.length === displays.length) {
    // One capture per display, listed in the same (RandR monitor) order.
    writable.forEach((source, index) => {
      source.display_id = String(displays[index].id);
    });
  } else if (sources.length === 1) {
    // A single shared screen: the display the user is working on.
    writable[0].display_id = String(pointerDisplayId);
  }
}
