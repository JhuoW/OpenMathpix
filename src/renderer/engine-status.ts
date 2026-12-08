import type { AppSettings, EngineStatuses, MfrStatus, OCREngine } from '../shared/types';

/** A saved selection alone does not mean its recognizer can run. */
export function engineIsActive(
  engine: OCREngine,
  settings:
    | (Pick<AppSettings, 'ocrEngine' | 'mfrModelEnabled' | 'textellerModelEnabled'> &
        Partial<Pick<AppSettings, 'screen2texModelEnabled'>>)
    | null,
  statuses: EngineStatuses | null,
  model: MfrStatus | null,
  textellerModel: MfrStatus | null = null,
  screen2texModel: MfrStatus | null = null,
): boolean {
  if (settings?.ocrEngine !== engine || statuses?.[engine].state !== 'ready') return false;
  if (engine === 'paddleocr') return true;
  const [selectedModel, enabled] = {
    mfr: [model, settings.mfrModelEnabled] as const,
    texteller: [textellerModel, settings.textellerModelEnabled] as const,
    screen2tex: [screen2texModel, settings.screen2texModelEnabled === true] as const,
  }[engine];
  return enabled && selectedModel?.state === 'ready' && selectedModel.operational === true;
}
