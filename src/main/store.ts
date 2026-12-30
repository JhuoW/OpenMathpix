import Store from 'electron-store';
import { safeStorage } from 'electron';
import type { AppSettings } from '../shared/types';
import {
  defaultSnipHotkey,
  migrateMacOSDefaultSnipHotkey,
  validateSettingsUpdates,
} from '../shared/settings';
import { cloudConfigurationFingerprint, type CloudEngine } from './engine-configuration';
import { installerLanguageUpdate, type InstallerLanguage } from './installer-language';
import { languageForLocales } from './linux-desktop';

/**
 * The engine a new profile starts with: the local model that the first-run guide and Settings
 * recommend. Its model is downloaded from the guide; a profile that already has an engine saved
 * keeps it.
 */
const DEFAULT_OCR_ENGINE = 'screen2tex' as const;
// On macOS the unsigned preview only registers a Login Item after the user opts in.
const DEFAULT_LAUNCH_AT_LOGIN = process.platform !== 'darwin';

const defaults = {
  ocrEngine: DEFAULT_OCR_ENGINE,
  mfrModelPath: '',
  mfrModelEnabled: true,
  mfrDownloadDirectory: '',
  apiUrl: '',
  pipeline: 'PP-StructureV3' as const,
  snipHotkey: defaultSnipHotkey(process.platform),
  defaultOutputFormat: 'latex' as const,
  historyLimit: 100,
  theme: 'system' as const,
  language: 'en' as const,
  afterSnip: 'window' as const,
  transparentSnip: false,
  latexCopyStyle: 'plain' as const,
  cleanLatex: true,
  modelSource: 'huggingface' as const,
  launchAtLogin: DEFAULT_LAUNCH_AT_LOGIN,
  autoCheckUpdates: true,
  encryptedToken: '',
  textellerModelPath: '',
  textellerModelEnabled: true,
  textellerDownloadDirectory: '',
  screen2texModelPath: '',
  screen2texModelEnabled: true,
  screen2texDownloadDirectory: '',
  verifiedCloudConfigurations: {} as Partial<Record<CloudEngine, string>>,
};

type StoredSettings = Omit<AppSettings, 'accessToken'> & {
  encryptedToken: string;
  verifiedCloudConfigurations: Partial<Record<CloudEngine, string>>;
  localMfrDefaultApplied?: boolean;
  trayHintShown?: boolean;
  installerLanguageApplied?: string;
  /** When an automatic update check last reached GitHub (ms since the epoch). */
  lastUpdateCheck?: number;
  /** Linux: the first start has taken the desktop's language. */
  systemLanguageApplied?: boolean;
  /** Windows: DirectX does not capture every monitor here, so start with GDI (capture-mode.ts). */
  gdiCapture?: boolean;
  macSnipHotkeyMigrated?: boolean;
};
const store = new Store<StoredSettings>({ defaults });
let launchAtLoginOverride: boolean | undefined;

if (process.platform === 'darwin') {
  const migration = migrateMacOSDefaultSnipHotkey(
    store.get('snipHotkey'),
    store.get('macSnipHotkeyMigrated') === true,
  );
  if (!store.get('macSnipHotkeyMigrated') || migration.hotkey !== store.get('snipHotkey')) {
    try {
      store.set({
        snipHotkey: migration.hotkey,
        macSnipHotkeyMigrated: migration.migrationApplied,
      });
    } catch (error) {
      // A read-only profile must not prevent startup; the next writable run can retry migration.
      console.warn('Could not migrate the macOS default snip shortcut:', error);
    }
  }
}

export function getLastUpdateCheck(): number | undefined {
  const value = store.get('lastUpdateCheck');
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function recordUpdateCheck(time: number): void {
  try {
    store.set('lastUpdateCheck', time);
  } catch {
    // A read-only profile only means the next start checks again.
  }
}

export function usesGdiCapture(): boolean {
  return store.get('gdiCapture') === true;
}

export function rememberGdiCapture(): void {
  try {
    store.set('gdiCapture', true);
  } catch {
    // A read-only profile only means that the next start captures as before.
  }
}

/**
 * Linux packages have no installer page to choose a language on: the first start follows the
 * desktop's preferred languages, once. A language picked later in the app is kept.
 */
export function applySystemLanguageOnce(locales: readonly string[]): void {
  if (store.get('systemLanguageApplied') === true) return;
  try {
    store.set({ language: languageForLocales(locales), systemLanguageApplied: true });
  } catch {
    // A read-only profile keeps its current language rather than failing to start.
  }
}

/** Start in the language chosen in Setup, once per installation. */
export function applyInstallerLanguage(choice: InstallerLanguage | undefined): boolean {
  const update = installerLanguageUpdate(choice, store.get('installerLanguageApplied'));
  if (!update) return false;
  try {
    store.set(update);
  } catch {
    // A read-only profile keeps its current language rather than failing to start.
    return false;
  }
  return true;
}

/**
 * Whether the user has been told once that closing the window keeps OpenMathpix running
 * in the notification area. Returns true the first time and records it.
 */
export function takeFirstTrayHint(): boolean {
  if (store.get('trayHintShown') === true) return false;
  try {
    store.set('trayHintShown', true);
  } catch {
    // A read-only profile must not prevent closing the window.
  }
  return true;
}

// Earlier versions persisted PaddleOCR as a default, so changing `defaults`
// alone cannot fix their first launch after upgrading. Apply the local default
// once, keeping credentials and all other preferences; subsequent choices persist.
// The flag keeps the name it was first saved under (the default was MFR-1.5 then), so a profile
// that has already been through this is not switched again.
if (store.get('localMfrDefaultApplied') !== true) {
  store.set({ ocrEngine: DEFAULT_OCR_ENGINE, localMfrDefaultApplied: true });
}

export function getSettings(): AppSettings {
  let accessToken = '';
  const encrypted = store.get('encryptedToken') as string;
  if (encrypted && safeStorage.isEncryptionAvailable()) {
    try {
      accessToken = safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
    } catch {
      accessToken = '';
    }
  }
  return {
    // After the one-time migration, use the user's saved engine choice. An engine this
    // version does not ship (e.g. from a pre-release build) falls back to MFR-1.5, as it did
    // before screen2tex became the default of new profiles: such a profile was set up then.
    ocrEngine: (['mfr', 'paddleocr', 'texteller', 'screen2tex'] as const).includes(
      store.get('ocrEngine', 'mfr'),
    )
      ? store.get('ocrEngine', 'mfr')
      : 'mfr',
    mfrModelPath: store.get('mfrModelPath', ''),
    mfrModelEnabled: store.get('mfrModelEnabled', true),
    mfrDownloadDirectory: store.get('mfrDownloadDirectory', ''),
    apiUrl: store.get('apiUrl') as string,
    accessToken,
    textellerModelPath: store.get('textellerModelPath', ''),
    textellerModelEnabled: store.get('textellerModelEnabled', true),
    textellerDownloadDirectory: store.get('textellerDownloadDirectory', ''),
    screen2texModelPath: store.get('screen2texModelPath', ''),
    screen2texModelEnabled: store.get('screen2texModelEnabled', true),
    screen2texDownloadDirectory: store.get('screen2texDownloadDirectory', ''),
    pipeline: store.get('pipeline') as AppSettings['pipeline'],
    snipHotkey: store.get('snipHotkey') as string,
    defaultOutputFormat: store.get('defaultOutputFormat') as AppSettings['defaultOutputFormat'],
    historyLimit: store.get('historyLimit') as number,
    theme: store.get('theme') as AppSettings['theme'],
    language: store.get('language', 'en'),
    afterSnip: store.get('afterSnip', 'window'),
    transparentSnip: store.get('transparentSnip', false) === true,
    latexCopyStyle: store.get('latexCopyStyle', 'plain'),
    cleanLatex: store.get('cleanLatex', true),
    modelSource: store.get('modelSource', 'huggingface'),
    launchAtLogin: launchAtLoginOverride ?? store.get('launchAtLogin', DEFAULT_LAUNCH_AT_LOGIN),
    autoCheckUpdates: store.get('autoCheckUpdates', true),
  };
}

/** Let a read-only profile show the OS's effective Login Items state without writing it. */
export function setLaunchAtLoginOverride(value: boolean): void {
  launchAtLoginOverride = value;
}

export function isCloudConfigurationVerified(settings: AppSettings, engine: CloudEngine): boolean {
  return (
    store.get('verifiedCloudConfigurations', {})[engine] ===
    cloudConfigurationFingerprint(settings, engine)
  );
}

export function setSettings(updates: Partial<AppSettings>, verifiedEngine?: CloudEngine): void {
  const { accessToken, ...rest } = validateSettingsUpdates(updates);
  const values: Record<string, unknown> = { ...rest };
  if (accessToken !== undefined) {
    if (!accessToken) {
      values.encryptedToken = '';
    } else {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error(
          'Secure token storage is unavailable. Enable your system keyring and try again.',
        );
      }
      values.encryptedToken = safeStorage.encryptString(accessToken).toString('base64');
    }
  }
  if (verifiedEngine) {
    values.verifiedCloudConfigurations = {
      ...store.get('verifiedCloudConfigurations', {}),
      [verifiedEngine]: cloudConfigurationFingerprint(
        { ...getSettings(), ...updates },
        verifiedEngine,
      ),
    };
  }
  // Write the validated update in one operation, including the encrypted token.
  store.set(values);
  // A successful explicit choice supersedes the temporary OS-derived override.
  if (updates.launchAtLogin !== undefined) launchAtLoginOverride = undefined;
}
