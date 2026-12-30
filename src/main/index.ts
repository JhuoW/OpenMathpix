import {
  app,
  BrowserWindow,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  nativeTheme,
  dialog,
  shell,
  desktopCapturer,
  screen,
  systemPreferences,
} from 'electron';
import os from 'os';
import path from 'path';
import {
  applyInstallerLanguage,
  applySystemLanguageOnce,
  getLastUpdateCheck,
  getSettings,
  recordUpdateCheck,
  setLaunchAtLoginOverride,
  setSettings,
  takeFirstTrayHint,
} from './store';
import { scheduleUpdateChecks, type UpdateSchedule } from './update-schedule';
import { readInstallerLanguage } from './installer-language';
import { issueUrl, userGuideUrl } from './release-version';
import { translate } from '../shared/i18n';
import { showPopup } from './popup';
import { IPC, type AppSettings, type HotkeyStatus } from '../shared/types';
import { validateSettingsUpdates } from '../shared/settings';
import { saveWithShortcut } from './shortcuts';
import { initDb } from './db';
import { registerIpcHandlers } from './ipc';
import { startSnip } from './capture';
import { applyCaptureMode, handleMissingDisplays } from './capture-mode';
import {
  disposeMfr,
  localModels,
  prepareMfrModel,
  prepareClearMfrModel,
  releaseUnusedModels,
  warmMfr,
} from './mfr';
import { guardNavigation } from './navigation';
import { createSettingsService } from './settings-service';
import { testConnection } from '../services/paddleocr';
import { broadcastEngineStatuses, cloudEngineStatus } from './engine-status';
import { adoptLegacyManagedDownloads } from './managed-downloads';
import { assertModelOutsideAppInstallation, isModelOutsideAppInstallation } from './model-location';
import { createWindowCloseHandler } from './window-close';
import { flushBeforeQuit } from './shutdown';
import { attachTextContextMenu } from './text-context-menu';
import { showAboutWindow } from './about';
import {
  checkForUpdates,
  checkForUpdatesInBackground,
  isUpdateInstallPending,
  runPendingInstaller,
} from './updates';
import {
  setLaunchAtLogin,
  START_HIDDEN_ARG,
  startedAtLogin,
  syncLaunchAtLogin,
} from './login-item';
import { loginAtLoginAfterFailure } from './login-item-policy';
import {
  createApplicationMenuTemplate,
  createTrayMenuTemplate,
  getNativeText,
} from './native-menus';
import { linuxCommand, withDisplayIds, type LinuxCommand } from './linux-desktop';
import { shouldBackgroundMacQuit } from './mac-app-lifecycle';

const DOCK_HIDE_COOLDOWN_MS = 1100;

// Ensure only one instance runs at a time
const gotLock = app.requestSingleInstanceLock();
const uninstallExit = process.argv.includes('--quit-for-uninstall');
if (!gotLock || uninstallExit) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let quitPending = false;
let restartOnQuit = false;
let explicitExitRequested = false;
/*
 * Screen Recording's "Quit & Reopen" arrives as a native quit. Normal native quits are
 * converted to a tray hide, so remember an unresolved capture request and let this quit pass.
 */
let screenPermissionRestartRequested = false;
let lastDockVisibilityChange = 0;
let dockHideTimer: ReturnType<typeof setTimeout> | undefined;
let ipcOperations: { waitForIdle(timeoutMs?: number): Promise<boolean> } | undefined;
let updateSettings: ((updates: Partial<AppSettings>) => Promise<AppSettings>) | undefined;
let menuLanguage: AppSettings['language'] | undefined;
let launchAtLogin: boolean | undefined;
let autoCheckUpdates: boolean | undefined;
let updateChecks: UpdateSchedule | undefined;

/**
 * Automatic update checks run in the installed app. Development runs only check when a test
 * asks for it (OPENMATHPIX_UPDATE_CHECK=1), optionally with a shorter first delay.
 */
function startUpdateChecks(): void {
  const testRun = !app.isPackaged && process.env.OPENMATHPIX_UPDATE_CHECK === '1';
  if (!app.isPackaged && !testRun) return;
  const testDelay = Number(process.env.OPENMATHPIX_UPDATE_CHECK_DELAY_MS);
  updateChecks = scheduleUpdateChecks({
    enabled: () => getSettings().autoCheckUpdates,
    lastCheck: getLastUpdateCheck,
    record: recordUpdateCheck,
    check: checkForUpdatesInBackground,
    firstDelayMs: testRun && testDelay >= 0 ? testDelay : undefined,
  });
}

function showMainWindow(): void {
  if (
    process.platform === 'darwin' &&
    screenPermissionRestartRequested &&
    systemPreferences.getMediaAccessStatus('screen') === 'granted'
  ) {
    screenPermissionRestartRequested = false;
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function showDockIcon(): void {
  if (process.platform !== 'darwin' || !app.dock) return;
  clearTimeout(dockHideTimer);
  dockHideTimer = undefined;
  lastDockVisibilityChange = Date.now();
  if (app.dock.isVisible()) return;
  void app.dock.show().catch((error) => console.warn('Could not show the Dock icon:', error));
}

/** Hide only the Dock entry; the tray process and its menu remain available. */
function hideDockIcon(): void {
  if (process.platform !== 'darwin' || !app.dock?.isVisible()) return;
  // Electron may ignore dock.hide() calls made within one second of another Dock action.
  const delay = Math.max(0, DOCK_HIDE_COOLDOWN_MS - (Date.now() - lastDockVisibilityChange));
  if (delay > 0) {
    clearTimeout(dockHideTimer);
    dockHideTimer = setTimeout(() => {
      dockHideTimer = undefined;
      if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) hideDockIcon();
    }, delay);
    return;
  }
  app.dock.hide();
  lastDockVisibilityChange = Date.now();
}

function hideToMenuBar(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.close();
}

function requestExit(): void {
  // Only the explicit Exit command should let macOS terminate the menu-bar process.
  explicitExitRequested = true;
  app.quit();
}

app.on('second-instance', (_event, argv) => {
  // Linux: `openmathpix --snip` (or --recognize-clipboard) run by a system keyboard shortcut.
  if (
    globalThis.__OPENMATHPIX_LINUX__ &&
    process.platform === 'linux' &&
    runLinuxCommand(linuxCommand(argv))
  )
    return;
  // The uninstaller uses the same flush-and-confirm path as File > Exit.
  if (argv.includes('--quit-for-uninstall')) app.quit();
  // The sign-in entry of an already running copy must not pop the window open.
  else if (!startedAtLogin(argv)) showMainWindow();
});

// Every window, including snip overlays, stays on the application's own pages.
app.on('web-contents-created', (_event, contents) => {
  guardNavigation(contents, (url) => shell.openExternal(url));
});

// The taskbar groups and pins windows by this identity. It must match `appId` in
// electron-builder.yml, which the installer's Start menu shortcut carries; development runs
// (electron.exe) use their own ID so they are never grouped with the installed app.
if (process.platform === 'win32') {
  app.setAppUserModelId(app.isPackaged ? 'com.openmathpix.app' : 'com.openmathpix.app.dev');
}

// Windows: capture the screen in the way that reaches every monitor of this computer.
applyCaptureMode();

// Linux (Wayland sessions): apps may register global shortcuts only through the desktop portal.
if (globalThis.__OPENMATHPIX_LINUX__ && process.platform === 'linux')
  app.commandLine.appendSwitch('enable-features', 'GlobalShortcutsPortal');

/** Icons generated by `npm run icons`; packaged builds copy them to the resources folder. */
function iconResource(name: string): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, name)
    : path.join(__dirname, '../../build', name);
}

function getIconPath(): string {
  // Windows picks the matching size from the .ico for every display scale factor.
  return iconResource(process.platform === 'win32' ? 'icon.ico' : 'icon.png');
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    minWidth: 480,
    minHeight: 400,
    show: false,
    icon: getIconPath(),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  win.on('show', showDockIcon);
  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  // Started at sign-in: stay in the notification area until the user opens the window.
  win.once('ready-to-show', () => {
    // Linux: started by `--snip` or `--recognize-clipboard`, which shows what it needs.
    if (
      globalThis.__OPENMATHPIX_LINUX__ &&
      process.platform === 'linux' &&
      linuxCommand(process.argv)
    )
      return;
    if (!startedAtLogin()) win.show();
    else hideDockIcon();
  });
  attachTextContextMenu(win, () => getSettings().language);

  win.on(
    'close',
    createWindowCloseHandler({
      isQuitting: () => isQuitting,
      isDestroyed: () => win.isDestroyed(),
      hide: () => {
        win.hide();
        hideDockIcon();
        // The window vanishing could look like an exit: say once where the app went.
        if (takeFirstTrayHint()) showTrayHint();
      },
    }),
  );

  return win;
}

function showTrayHint(): void {
  const language = getSettings().language;
  showPopup({
    title: translate(language, 'OpenMathpix is still running'),
    body: translate(
      language,
      'Use the snip shortcut any time. To exit, right-click the tray icon and choose Exit.',
    ),
    hint: translate(language, 'Click to open OpenMathpix'),
    closeLabel: translate(language, 'Close'),
    kind: 'info',
    durationMs: 9000,
    language,
  });
}

function createTray(): void {
  if (process.platform === 'win32') {
    tray = new Tray(getIconPath());
  } else {
    const mac = process.platform === 'darwin';
    const icon = nativeImage.createFromPath(iconResource(mac ? 'tray-mac.png' : 'tray.png'));
    // macOS tints template images to match the current menu-bar appearance.
    if (mac) icon.setTemplateImage(true);
    tray = new Tray(icon);
  }
  tray.setToolTip('OpenMathpix');

  tray.on('click', showMainWindow);
}

function refreshNativeMenus(): void {
  const language = getSettings().language;
  const actions = {
    changeLanguage: (next: AppSettings['language']) => {
      // Native radio items toggle before their callback. Restore the saved value
      // until the settings transaction has succeeded, including on write failure.
      refreshNativeMenus();
      void updateSettings?.({ language: next }).catch(() => {
        refreshNativeMenus();
        const text = getNativeText(getSettings().language);
        if (!mainWindow || mainWindow.isDestroyed() || isQuitting) return;
        void dialog
          .showMessageBox(mainWindow, {
            type: 'error',
            title: 'OpenMathpix',
            message: text.languageFailed,
            detail: text.languageFailedDetail,
          })
          .catch(() => {});
      });
    },
    snip: triggerSnip,
    hideToMenuBar,
    open: showMainWindow,
    settings: () => {
      showMainWindow();
      mainWindow?.webContents.send(IPC.NAVIGATE, 'settings');
    },
    result: () => {
      showMainWindow();
      mainWindow?.webContents.send(IPC.NAVIGATE, 'result');
    },
    history: () => {
      showMainWindow();
      mainWindow?.webContents.send(IPC.NAVIGATE, 'history');
    },
    pasteImage: () => {
      if (quitPending) return;
      showMainWindow();
      mainWindow?.webContents.send(IPC.PASTE_IMAGE_REQUEST);
    },
    copyResult: () => {
      mainWindow?.webContents.send(IPC.COPY_RESULT_REQUEST);
    },
    about: () => {
      showMainWindow();
      if (mainWindow) {
        showAboutWindow(mainWindow, getSettings().language, iconResource('icon.png'));
      }
    },
    checkUpdates: () => {
      showMainWindow();
      if (mainWindow) void checkForUpdates(mainWindow, getSettings().language).catch(console.warn);
    },
    openGuide: () => {
      void shell.openExternal(userGuideUrl(getSettings().language)).catch(() => undefined);
    },
    reportIssue: () => {
      const url = issueUrl({
        version: app.getVersion(),
        os: `${os.type() === 'Windows_NT' ? 'Windows' : os.type()} ${os.release()}`,
        arch: process.arch,
      });
      void shell.openExternal(url).catch(() => undefined);
    },
    quit: requestExit,
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(createApplicationMenuTemplate(language, process.platform, actions)),
  );
  tray?.setContextMenu(Menu.buildFromTemplate(createTrayMenuTemplate(language, actions)));
  menuLanguage = language;
}

function snip(): Promise<void> {
  if (!mainWindow || quitPending || isQuitting) return Promise.resolve();
  if (
    process.platform === 'darwin' &&
    systemPreferences.getMediaAccessStatus('screen') !== 'granted'
  ) {
    screenPermissionRestartRequested = true;
  }
  // Load the model while the user selects a region; the first recognition is then faster.
  void warmMfr().catch(() => undefined);
  return startSnip(mainWindow, {
    afterSnip: () => getSettings().afterSnip,
    transparent: getSettings().transparentSnip,
    onMissingDisplays: () => void handleMissingDisplays(restart).catch(console.warn),
    onScreenCaptureReady: () => {
      screenPermissionRestartRequested = false;
    },
  });
}

/** Exit as usual, saving everything, and start again. */
function restart(): void {
  restartOnQuit = true;
  app.quit();
}

function triggerSnip(): void {
  void snip();
}

/** Linux command-line action: recognize the image on the clipboard (as File > Recognize Clipboard Image). */
function recognizeClipboardImage(): void {
  if (quitPending) return;
  showMainWindow();
  mainWindow?.webContents.send(IPC.PASTE_IMAGE_REQUEST);
}

/** Linux: run `--snip` / `--recognize-clipboard`; true when the command line had one. */
function runLinuxCommand(command: LinuxCommand | undefined): boolean {
  if (command === 'snip') triggerSnip();
  else if (command === 'recognize-clipboard') recognizeClipboardImage();
  return command !== undefined;
}

function registerGlobalShortcut(): void {
  const settings = getSettings();
  try {
    if (!globalShortcut.register(settings.snipHotkey, triggerSnip)) {
      // Reported in the window: see hotkeyStatus().
      console.warn('Snip hotkey unavailable:', settings.snipHotkey);
    }
  } catch (error) {
    console.warn('Could not register snip hotkey:', error);
  }
}

let hotkeySuspended = false;

/**
 * Settings records a new hotkey from key presses. Pressing the current hotkey there must
 * reach the recorder instead of starting a snip, so it is unregistered while recording.
 */
function suspendHotkey(suspended: boolean): void {
  hotkeySuspended = suspended;
  const accelerator = getSettings().snipHotkey;
  if (suspended) globalShortcut.unregister(accelerator);
  else if (!globalShortcut.isRegistered(accelerator)) registerGlobalShortcut();
}

/** The registration itself is the source of truth; another application may own the hotkey. */
function hotkeyStatus(retry: boolean): HotkeyStatus {
  const accelerator = getSettings().snipHotkey;
  if (retry && !globalShortcut.isRegistered(accelerator)) registerGlobalShortcut();
  return { accelerator, registered: globalShortcut.isRegistered(accelerator) };
}

function applyTheme(): void {
  const settings = getSettings();
  if (settings.theme === 'system') {
    nativeTheme.themeSource = 'system';
  } else {
    nativeTheme.themeSource = settings.theme;
  }
}

app.whenReady().then(async () => {
  // `ready` still fires in a second instance that is quitting. It must not open windows,
  // a tray icon or the model, nor write to the running instance's profile.
  if (!gotLock || uninstallExit) return;
  if (app.isPackaged) applyInstallerLanguage(readInstallerLanguage(process.resourcesPath));
  if (globalThis.__OPENMATHPIX_LINUX__ && process.platform === 'linux') {
    applySystemLanguageOnce(app.getPreferredSystemLanguages());
    // Tell the snip code which display each capture shows (see linux-desktop.ts).
    desktopCapturer.getSources = withDisplayIds(
      desktopCapturer.getSources.bind(desktopCapturer),
      () => screen.getAllDisplays(),
      () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id,
    );
  }
  let initialSettings = getSettings();
  const executablePath = app.getPath('exe');
  const storedModelLocationKeys = [
    'mfrModelPath',
    'mfrDownloadDirectory',
    'textellerModelPath',
    'textellerDownloadDirectory',
    'screen2texModelPath',
    'screen2texDownloadDirectory',
  ] as const;
  const rejectedModelPaths: Partial<AppSettings> = {};
  // A path we cannot canonicalize is unsafe to claim during migration, even if it stays saved.
  const skippedMigrationPaths = new Set<(typeof storedModelLocationKeys)[number]>();
  // Validate persisted paths before migration can write managed-download markers or restore a model.
  for (const key of storedModelLocationKeys) {
    const directory = initialSettings[key];
    if (!directory) continue;
    if (!path.isAbsolute(directory)) {
      rejectedModelPaths[key] = '';
      skippedMigrationPaths.add(key);
      console.warn(`Clearing relative stored ${key}; model locations must be absolute.`);
      continue;
    }
    try {
      if (
        !isModelOutsideAppInstallation(directory, app.isPackaged, process.platform, executablePath)
      ) {
        rejectedModelPaths[key] = '';
        skippedMigrationPaths.add(key);
        console.warn(`Clearing stored ${key} inside the application bundle.`);
      }
    } catch (error) {
      // Preserve the saved value for repair, but do not let migration claim an unverified folder.
      skippedMigrationPaths.add(key);
      console.warn(`Could not validate stored ${key}; skipping it during model migration:`, error);
    }
  }
  if (Object.keys(rejectedModelPaths).length > 0) {
    initialSettings = { ...initialSettings, ...rejectedModelPaths };
    try {
      setSettings(rejectedModelPaths);
    } catch (error) {
      console.warn('Could not clear stored model paths inside the application bundle:', error);
    }
  }
  // Only validated saved paths may guide legacy adoption; unsafe paths must not gain ownership.
  const migrationPath = (key: (typeof storedModelLocationKeys)[number]) =>
    skippedMigrationPaths.has(key) ? undefined : initialSettings[key] || undefined;
  await adoptLegacyManagedDownloads(app.getPath('userData'), {
    downloadRoot: migrationPath('mfrDownloadDirectory'),
    modelPath: migrationPath('mfrModelPath'),
    textellerDownloadRoot: migrationPath('textellerDownloadDirectory'),
    textellerModelPath: migrationPath('textellerModelPath'),
  }).catch((error) => console.warn('Could not register existing model downloads:', error));
  initDb();
  launchAtLogin = initialSettings.launchAtLogin;
  autoCheckUpdates = initialSettings.autoCheckUpdates;
  try {
    launchAtLogin = syncLaunchAtLogin(launchAtLogin);
  } catch (error) {
    console.warn('Could not register OpenMathpix to start at sign-in:', error);
  }
  mainWindow = createMainWindow();
  const settingsService = createSettingsService({
    read: getSettings,
    assertModelDirectory: (directory) =>
      assertModelOutsideAppInstallation(
        directory,
        app.isPackaged,
        process.platform,
        app.getPath('exe'),
      ),
    persist: (input, verifiedEngine) => {
      const updates = validateSettingsUpdates(input);
      const previous = getSettings();
      const previousTheme = nativeTheme.themeSource;
      try {
        if (updates.theme !== undefined) nativeTheme.themeSource = updates.theme;
        if (updates.snipHotkey !== undefined) {
          saveWithShortcut(
            previous.snipHotkey,
            updates.snipHotkey,
            globalShortcut,
            triggerSnip,
            () => setSettings(updates, verifiedEngine),
          );
        } else {
          // An unavailable startup shortcut must not block unrelated settings changes.
          setSettings(updates, verifiedEngine);
        }
      } catch (error) {
        nativeTheme.themeSource = previousTheme;
        throw error;
      }
    },
    prepareModel: prepareMfrModel,
    prepareClearModel: prepareClearMfrModel,
    prepareTextellerModel: localModels.texteller.prepare,
    prepareClearTextellerModel: localModels.texteller.prepareClear,
    prepareScreen2texModel: localModels.screen2tex.prepare,
    prepareClearScreen2texModel: localModels.screen2tex.prepareClear,
    testCloud: testConnection,
    validationStarted: (settings) => cloudEngineStatus(settings, { state: 'checking' }),
    validationFailed: (settings, error) =>
      cloudEngineStatus(settings, {
        state: 'error',
        error: error instanceof Error ? error.message : 'Connection failed',
      }),
    changed: (settings) => {
      let changedSettings = settings;
      void broadcastEngineStatuses();
      // Free the previous engine's model as soon as another engine is in use.
      releaseUnusedModels(settings.ocrEngine);
      if (settings.launchAtLogin !== launchAtLogin) {
        let effectiveSetting = settings.launchAtLogin;
        try {
          effectiveSetting = setLaunchAtLogin(effectiveSetting);
        } catch (error) {
          console.warn('Could not change the sign-in entry:', error);
          if (process.platform === 'darwin') {
            try {
              effectiveSetting = loginAtLoginAfterFailure(
                launchAtLogin ?? settings.launchAtLogin,
                app.getLoginItemSettings().openAtLogin,
              );
            } catch (readError) {
              console.warn('Could not confirm the macOS Login Items state:', readError);
              effectiveSetting = launchAtLogin ?? settings.launchAtLogin;
            }
          }
        }
        // Persist and return the OS's effective state when ad-hoc macOS registration fails.
        launchAtLogin = effectiveSetting;
        if (effectiveSetting !== settings.launchAtLogin) {
          changedSettings = { ...settings, launchAtLogin: effectiveSetting };
          try {
            setSettings({ launchAtLogin: effectiveSetting });
          } catch (error) {
            console.warn('Could not save the effective sign-in setting:', error);
            setLaunchAtLoginOverride(effectiveSetting);
          }
        }
      }
      if (settings.autoCheckUpdates !== autoCheckUpdates) {
        autoCheckUpdates = settings.autoCheckUpdates;
        // Switched on: check soon if a day has passed, rather than at the next hourly look.
        if (autoCheckUpdates) updateChecks?.checkSoon();
      }
      if (settings.language !== menuLanguage) {
        try {
          refreshNativeMenus();
        } catch (error) {
          // The saved setting remains authoritative if menus disappear during shutdown.
          console.warn('Could not refresh application menus:', error);
        }
      }
      for (const win of BrowserWindow.getAllWindows()) {
        try {
          if (!win.isDestroyed()) win.webContents.send(IPC.SETTINGS_CHANGED, changedSettings);
        } catch {
          // A closing renderer must not turn a successful commit into a failed update.
        }
      }
      return changedSettings;
    },
  });
  updateSettings = settingsService.update;
  ipcOperations = registerIpcHandlers(
    mainWindow,
    settingsService.update,
    settingsService.clearModel,
    {
      snip,
      showMainWindow,
      hotkeyStatus,
      suspendHotkey,
      isQuitting: () => quitPending || isQuitting,
      connectEngine: async (updates) => {
        const settings = await settingsService.connect(updates);
        cloudEngineStatus(settings, { state: 'ready' });
        return settings;
      },
    },
  );
  // Recording stops when the window loses focus; never leave the hotkey switched off,
  // even if the page could not report it (e.g. the renderer was reloaded or crashed).
  const resumeHotkey = () => {
    if (hotkeySuspended) suspendHotkey(false);
  };
  mainWindow.on('blur', resumeHotkey);
  mainWindow.webContents.on('did-start-navigation', resumeHotkey);
  mainWindow.webContents.on('render-process-gone', resumeHotkey);
  createTray();
  refreshNativeMenus();
  registerGlobalShortcut();
  applyTheme();
  startUpdateChecks();
  if (globalThis.__OPENMATHPIX_LINUX__ && process.platform === 'linux') {
    // A first start by `--snip` / `--recognize-clipboard` acts once the page can show the result.
    const command = linuxCommand(process.argv);
    const win = mainWindow;
    if (command) win.webContents.once('did-finish-load', () => runLinuxCommand(command));
  }
  // Restore a downloaded/selected local model without forcing first-time users to download.
  // Reapplying the already saved local engine performs strict model validation.
  const selectedEngine = getSettings().ocrEngine;
  if (selectedEngine !== 'paddleocr')
    void localModels[selectedEngine]
      .getStatus()
      .then((status) => {
        if (getSettings().ocrEngine === selectedEngine && status.state === 'ready') {
          return settingsService.update({ ocrEngine: selectedEngine });
        }
      })
      .catch((error) => console.warn('Could not restore the saved local model:', error));
});

app.on('window-all-closed', () => {
  // Keep running in tray on all platforms
});

app.on('activate', showMainWindow);

app.on('will-quit', () => {
  clearTimeout(dockHideTimer);
  globalShortcut.unregisterAll();
  updateChecks?.stop();
  disposeMfr();
  // A downloaded update the user chose to install starts once everything is saved.
  runPendingInstaller();
  // The user asked for this restart: show the window even if the app had started hidden.
  if (restartOnQuit)
    app.relaunch({ args: process.argv.slice(1).filter((arg) => arg !== START_HIDDEN_ARG) });
  tray?.destroy();
  tray = null;
});

app.on('before-quit', (event) => {
  if (isQuitting || !gotLock || !mainWindow || mainWindow.isDestroyed()) return;
  const installingUpdate = isUpdateInstallPending();
  const screenPermissionRestart =
    process.platform === 'darwin' &&
    screenPermissionRestartRequested &&
    !explicitExitRequested &&
    !restartOnQuit &&
    !installingUpdate &&
    systemPreferences.getMediaAccessStatus('screen') === 'granted';
  /*
   * Apple may ask the app to quit after Screen Recording changes. Only bypass the normal tray
   * hide when that request follows a capture attempt and macOS confirms the new grant.
   */
  // Native Quit backgrounds to the tray; explicit Exit, restart, and update install really quit.
  if (
    shouldBackgroundMacQuit({
      platform: process.platform,
      explicitExit: explicitExitRequested,
      restarting: restartOnQuit,
      installingUpdate,
      screenPermissionRestart,
    })
  ) {
    event.preventDefault();
    mainWindow.hide();
    hideDockIcon();
    return;
  }
  event.preventDefault();
  if (quitPending) return;
  quitPending = true;
  const window = mainWindow;
  void (async () => {
    try {
      const results = await Promise.all([
        flushBeforeQuit(window),
        ipcOperations?.waitForIdle(12_000) ?? Promise.resolve(true),
      ]);
      const saved = results.every(Boolean);
      if (!saved && !screenPermissionRestart) {
        showMainWindow();
        const chinese = getSettings().language === 'zh-CN';
        const { response } = await dialog.showMessageBox(window, {
          type: 'warning',
          title: 'OpenMathpix',
          message: chinese
            ? '仍有未保存的更改或未完成的操作。'
            : 'Some changes or operations are still pending.',
          detail: chinese
            ? '返回应用以完成识别或修复保存错误。强制退出可能丢失尚未保存的内容。'
            : 'Return to finish recognition or resolve save errors. Exiting now may lose unsaved changes.',
          buttons: chinese ? ['返回应用', '仍然退出'] : ['Return to App', 'Exit Anyway'],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        });
        if (response !== 1) return;
      } else if (!saved) {
        console.warn(
          'Continuing with macOS Screen Recording restart despite pending saves or operations.',
        );
      }
      isQuitting = true;
      disposeMfr();
      tray?.destroy();
      tray = null;
      app.quit();
    } catch (error) {
      console.warn('Could not finish application shutdown:', error);
      if (screenPermissionRestart) {
        isQuitting = true;
        app.quit();
      } else {
        showMainWindow();
      }
    } finally {
      quitPending = false;
      // Staying in the app also cancels a restart; a later exit must be a plain exit.
      if (!isQuitting) {
        restartOnQuit = false;
        explicitExitRequested = false;
      }
    }
  })();
});
