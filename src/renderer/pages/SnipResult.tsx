import React from 'react';
import { useAppStore } from '../store';
import { useI18n } from '../hooks/useI18n';
import Preview, { imageSource } from '../components/Preview';
import { recognizeImage } from '../hooks/useOCR';
import { copyResult } from '../copy';
import { CopyIcon, WarningIcon } from '../components/Icons';
import { LATEX_COPY_LABELS } from '../../shared/latex-copy';
import { localModelInstalled } from '../settings-session';
import type { TranslationKey } from '../../shared/i18n';
import { isScreenCapturePermissionError } from '../../shared/errors';
import { acceleratorKeys, isMacPlatform } from '../hotkey';

const tabs: { key: 'latex' | 'markdown' | 'text' | 'image'; label: TranslationKey }[] = [
  { key: 'latex', label: 'LaTeX' },
  { key: 'markdown', label: 'Markdown' },
  { key: 'text', label: 'Text' },
  { key: 'image', label: 'Image' },
];

export default function SnipResult() {
  const { t, message } = useI18n();
  const {
    activeTab,
    setActiveTab,
    ocrResult,
    isRecognizing,
    error,
    currentImage,
    settings,
    setCurrentPage,
    setSettingsTab,
    showToast,
  } = useAppStore();
  const engine = settings?.ocrEngine;
  const screenCapturePermissionError = error ? isScreenCapturePermissionError(error) : false;
  const copyShortcut = acceleratorKeys('CommandOrControl+Shift+C', isMacPlatform()).join(' + ');
  const localName =
    engine === 'mfr'
      ? 'MFR-1.5'
      : engine === 'texteller'
        ? 'TexTeller'
        : engine === 'screen2tex'
          ? 'screen2tex'
          : null;
  const copyStyle = settings?.latexCopyStyle ?? 'plain';

  const retry = () => {
    if (currentImage) void recognizeImage(currentImage);
  };

  // Before the first result the start page needs no format tabs.
  const hasContent = !!ocrResult || !!currentImage || isRecognizing || !!error;

  return (
    <div className="flex flex-col h-full">
      {hasContent && (
        <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-gray-200 dark:border-gray-700">
          <div role="tablist" className="flex gap-1">
            {tabs.map(({ key, label }) => (
              <button
                key={key}
                role="tab"
                aria-selected={activeTab === key}
                onClick={() => setActiveTab(key)}
                className={`px-3 py-1 text-sm rounded-md transition-colors ${
                  activeTab === key
                    ? 'bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 font-medium'
                    : 'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                }`}
              >
                {t(label)}
              </button>
            ))}
          </div>

          {ocrResult && !isRecognizing && activeTab !== 'image' && (
            <button
              onClick={() => void copyResult(ocrResult, activeTab)}
              title={
                activeTab === 'latex'
                  ? `${t('Change the copy style in Settings.')} (${copyShortcut})`
                  : copyShortcut
              }
              className="btn-secondary"
            >
              <CopyIcon className="w-3.5 h-3.5" />
              {t('Copy')}
              {activeTab === 'latex' && copyStyle !== 'plain' && (
                <span className="text-xs text-gray-500 font-mono">
                  {LATEX_COPY_LABELS[copyStyle]}
                </span>
              )}
            </button>
          )}
        </div>
      )}

      {isRecognizing && (
        <div className="flex-1 flex items-center justify-center p-6">
          <div className="flex flex-col items-center gap-3 text-center">
            {currentImage && (
              <img
                src={imageSource(currentImage)}
                alt={t('Captured')}
                className="max-h-24 max-w-full rounded border border-gray-200 dark:border-gray-700 bg-white p-1 opacity-80"
              />
            )}
            <div className="w-7 h-7 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
            <span className="text-sm text-gray-500">
              {localName
                ? t('Recognizing with {model}...', { model: localName })
                : t('Recognizing...')}
            </span>
            {localName && (
              <span className="text-xs text-gray-400">
                {t('Processing the formula on this device.')}
              </span>
            )}
          </div>
        </div>
      )}

      {error && !isRecognizing && (
        <div className="flex-1 flex items-center justify-center p-6">
          <div
            role="alert"
            className={`flex flex-col items-center gap-3 ${
              screenCapturePermissionError ? 'w-full max-w-lg text-left' : 'max-w-md text-center'
            }`}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-red-50 text-red-500 dark:bg-red-900/30">
              <WarningIcon className="w-5 h-5" />
            </div>
            {screenCapturePermissionError ? (
              <>
                {/* TODO: Localize this macOS-only recovery copy when translation work is in scope. */}
                <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                  Screen recording access is required
                </h2>
                <p className="text-sm text-gray-600 dark:text-gray-300">
                  macOS is preventing OpenMathpix from reading the screen. Follow these steps:
                </p>
                <ol className="w-full list-decimal space-y-2 pl-5 text-sm text-gray-700 dark:text-gray-300">
                  <li>
                    Open{' '}
                    <strong>System Settings → Privacy &amp; Security → Screen Recording</strong> and
                    turn on <strong>OpenMathpix</strong>.
                  </li>
                  <li>
                    If OpenMathpix is not listed, click <strong>+</strong> and choose it from the
                    Applications folder.
                  </li>
                  <li>
                    {' '}
                    After changing access, choose <strong>OpenMathpix → Exit</strong> or choose{' '}
                    <strong>Exit</strong> from the menu-bar icon, then reopen the app.
                  </li>
                </ol>
              </>
            ) : (
              <p className="text-sm text-red-600 dark:text-red-400 break-words">{message(error)}</p>
            )}
            {currentImage && (
              <img
                src={imageSource(currentImage)}
                alt={t('Captured')}
                className="max-h-20 max-w-full rounded border border-gray-200 dark:border-gray-700 bg-white p-1"
              />
            )}
            {screenCapturePermissionError ? (
              <button
                onClick={() =>
                  void window.api
                    .openScreenRecordingSettings()
                    .catch(() =>
                      showToast('Could not open System Settings. Open Screen Recording manually.'),
                    )
                }
                className="btn-primary"
              >
                Open Screen Recording Settings
              </button>
            ) : engine && engine !== 'paddleocr' && !localModelInstalled(engine) ? (
              <button
                onClick={() => {
                  setSettingsTab('recognition');
                  setCurrentPage('settings');
                }}
                className="btn-primary"
              >
                {t('Open Model Settings')}
              </button>
            ) : currentImage ? (
              <button onClick={retry} className="btn-primary">
                {t('Retry')}
              </button>
            ) : null}
          </div>
        </div>
      )}

      {!isRecognizing && !error && <Preview />}
    </div>
  );
}
