import type { AppSettings } from './types';
import { LATEX_COPY_STYLES } from './latex-copy';

const LEGACY_DEFAULT_SNIP_HOTKEY = 'CommandOrControl+Shift+S';

export function defaultSnipHotkey(platform: string): string {
  // Avoid Command+Shift+S, which commonly means Save As on macOS.
  return platform === 'darwin' ? 'Control+Shift+S' : LEGACY_DEFAULT_SNIP_HOTKEY;
}

/** Update only the shipped default once, so custom shortcuts and later user changes survive. */
export function migrateMacOSDefaultSnipHotkey(
  hotkey: string,
  migrationApplied: boolean,
): { hotkey: string; migrationApplied: boolean } {
  if (migrationApplied) return { hotkey, migrationApplied };
  return {
    hotkey: hotkey === LEGACY_DEFAULT_SNIP_HOTKEY ? defaultSnipHotkey('darwin') : hotkey,
    migrationApplied: true,
  };
}

/** Validate at the IPC boundary as well as in the settings form. */
export function validateSettingsUpdates(input: unknown): Partial<AppSettings> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Invalid settings.');
  }
  const updates: Partial<AppSettings> = {};
  for (const [key, value] of Object.entries(input)) {
    switch (key) {
      case 'ocrEngine':
        if (
          value !== 'mfr' &&
          value !== 'paddleocr' &&
          value !== 'texteller' &&
          value !== 'screen2tex'
        )
          throw new Error('Unsupported OCR engine.');
        updates.ocrEngine = value;
        break;
      case 'mfrModelPath':
      case 'mfrDownloadDirectory':
      case 'textellerModelPath':
      case 'textellerDownloadDirectory':
      case 'screen2texModelPath':
      case 'screen2texDownloadDirectory':
        if (typeof value !== 'string' || value.includes('\0')) {
          throw new Error('Local model directory must be a valid path.');
        }
        updates[key] = value;
        break;
      case 'apiUrl': {
        if (typeof value !== 'string') throw new Error('API URL must be text.');
        const url = value.trim();
        if (url) {
          let parsed: URL;
          try {
            parsed = new URL(url);
          } catch {
            throw new Error('Enter a valid HTTP or HTTPS API URL.');
          }
          if (
            !['http:', 'https:'].includes(parsed.protocol) ||
            parsed.username ||
            parsed.password ||
            parsed.hash
          ) {
            throw new Error('Enter an HTTP or HTTPS API URL without credentials or a fragment.');
          }
        }
        updates.apiUrl = url;
        break;
      }
      case 'accessToken':
        if (typeof value !== 'string') throw new Error('Access Token must be text.');
        updates.accessToken = value.trim();
        break;
      case 'snipHotkey':
        if (typeof value !== 'string' || !value.trim())
          throw new Error('Snip Hotkey cannot be empty.');
        updates.snipHotkey = value.trim();
        break;
      case 'pipeline':
        if (
          !['PP-OCRv5', 'PP-StructureV3', 'PaddleOCR-VL', 'PaddleOCR-VL-1.5'].includes(
            value as string,
          )
        ) {
          throw new Error('Unsupported OCR pipeline.');
        }
        updates.pipeline = value as AppSettings['pipeline'];
        break;
      case 'defaultOutputFormat':
        if (!['latex', 'markdown', 'text'].includes(value as string))
          throw new Error('Unsupported output format.');
        updates.defaultOutputFormat = value as AppSettings['defaultOutputFormat'];
        break;
      case 'theme':
        if (!['light', 'dark', 'system'].includes(value as string))
          throw new Error('Unsupported theme.');
        updates.theme = value as AppSettings['theme'];
        break;
      case 'language':
        if (value !== 'en' && value !== 'zh-CN') throw new Error('Unsupported language.');
        updates.language = value;
        break;
      case 'afterSnip':
        if (value !== 'window' && value !== 'notify') throw new Error('Unsupported snip action.');
        updates.afterSnip = value;
        break;
      case 'transparentSnip':
        if (typeof value !== 'boolean') {
          throw new Error('Snipping without dimming must be on or off.');
        }
        updates.transparentSnip = value;
        break;
      case 'latexCopyStyle':
        if (!(LATEX_COPY_STYLES as readonly unknown[]).includes(value)) {
          throw new Error('Unsupported LaTeX copy style.');
        }
        updates.latexCopyStyle = value as AppSettings['latexCopyStyle'];
        break;
      case 'cleanLatex':
        if (typeof value !== 'boolean') throw new Error('LaTeX cleanup must be on or off.');
        updates.cleanLatex = value;
        break;
      case 'launchAtLogin':
        if (typeof value !== 'boolean') throw new Error('Start at sign-in must be on or off.');
        updates.launchAtLogin = value;
        break;
      case 'autoCheckUpdates':
        if (typeof value !== 'boolean') {
          throw new Error('Automatic update checks must be on or off.');
        }
        updates.autoCheckUpdates = value;
        break;
      case 'mfrModelEnabled':
      case 'textellerModelEnabled':
      case 'screen2texModelEnabled':
        if (typeof value !== 'boolean') throw new Error('Invalid local model state.');
        updates[key] = value;
        break;
      case 'modelSource':
        if (value !== 'huggingface' && value !== 'hf-mirror') {
          throw new Error('Unsupported model download source.');
        }
        updates.modelSource = value;
        break;
      case 'historyLimit':
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 10 || value > 500) {
          throw new Error('History Limit must be a whole number between 10 and 500.');
        }
        updates.historyLimit = value;
        break;
      default:
        throw new Error(`Unknown setting: ${key}`);
    }
  }
  return updates;
}
