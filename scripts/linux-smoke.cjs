// Linux checks of the packaged app, run on a virtual X display by the Linux release workflow:
//   xvfb-run -a --server-args="-screen 0 1600x1000x24" \
//     node scripts/linux-smoke.cjs <absolute-path-to-playwright-core> dist/linux/linux-unpacked
// Every run uses a fresh temporary HOME. Set SMOKE_ARTIFACTS to keep screenshots.
const { _electron: electron } = require(process.argv[2] || 'playwright-core');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { waitForApp } = require('./mfr/desktop-wait.cjs');

const root = path.resolve(__dirname, '..');
const appDir = path.resolve(process.argv[3] || path.join(root, 'dist/linux/linux-unpacked'));
const executable = path.join(appDir, 'openmathpix');
const artifacts = process.env.SMOKE_ARTIFACTS ? path.resolve(process.env.SMOKE_ARTIFACTS) : '';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const compact = (latex) => latex.replace(/\s/g, '');
const QUADRATIC = 'x=\\frac{-b\\pm\\sqrt{b^{2}-4ac}}{2a}';

// What the run is doing and the app it last started, so a stuck run can say where it is.
let running = 'starting';
let latestApp;

// Never let CI wait on a stuck app: give up on the whole run after 20 minutes.
setTimeout(() => {
  console.log(
    `::error title=Linux smoke test::The checks did not finish within 20 minutes; still running: ${running}`,
  );
  process.exit(1);
}, 20 * 60_000).unref();

/** Resolve with the promise, or reject once `ms` has passed. */
function withTimeout(promise, ms, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not finish within ${ms / 1000} s`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const results = [];
/** One check. Past its time limit it fails by name, so a call that never returns cannot stall the run. */
async function check(name, action, limitMs = 5 * 60_000) {
  running = name;
  try {
    await withTimeout(action(), limitMs, 'This check');
    results.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    results.push({ name, ok: false });
    let message = String(error && error.stack ? error.stack : error)
      .split('\n')
      .slice(0, 4)
      .join(' | ');
    if (latestApp && String(error && error.message).startsWith('This check did not finish'))
      message += ` | the app showed ${JSON.stringify(await appState(latestApp))}`;
    console.log(`FAIL ${name}\n  ${message}`);
    console.log(`::error title=Linux smoke test::${name}: ${message.replace(/\r?\n/g, ' ')}`);
  }
}

/** A fresh profile: HOME and the XDG folders live in one temporary directory. */
async function desktop(language) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'openmathpix-linux-'));
  const env = {
    ...process.env,
    HOME: home,
    XDG_CONFIG_HOME: path.join(home, '.config'),
    XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_DATA_HOME: path.join(home, '.local/share'),
    LANG: `${language}.UTF-8`,
    LANGUAGE: language,
  };
  delete env.LC_ALL;
  delete env.ELECTRON_RUN_AS_NODE;
  return { home, env, autostart: path.join(home, '.config/autostart/openmathpix.desktop') };
}

async function launch(profile, args = []) {
  const app = await electron.launch({
    executablePath: executable,
    // linux-unpacked's chrome-sandbox is not setuid root in CI; installed packages handle it.
    args: ['--no-sandbox', ...args],
    env: profile.env,
    timeout: 60_000,
  });
  latestApp = app;
  const page = await app.firstWindow();
  page.setDefaultTimeout(30_000);
  await page.waitForFunction(() => Boolean(window.api));
  // Record (without answering) every message box, so a failure can say what was on screen.
  await app.evaluate(({ dialog }) => {
    globalThis.smokeDialogs = [];
    const original = dialog.showMessageBox.bind(dialog);
    dialog.showMessageBox = (...args) => {
      const options = args.find((arg) => arg && typeof arg === 'object' && 'message' in arg);
      globalThis.smokeDialogs.push({ message: options?.message, detail: options?.detail });
      return original(...args);
    };
  });
  return { app, page };
}

/** What the app shows, for failure messages; never waits on an unresponsive app for long. */
async function appState(app) {
  const state = app.evaluate(({ BrowserWindow }) => ({
    dialogs: globalThis.smokeDialogs ?? [],
    windows: BrowserWindow.getAllWindows().map((window) => ({
      page: window.webContents.getURL().split('/').pop(),
      visible: window.isVisible(),
    })),
  }));
  return withTimeout(state, 5000, 'Reading the app state').catch((error) => error.message);
}

/** Close the app; if it does not exit in time, kill it so the run can continue. */
async function closeApp(app) {
  if (!app) return;
  const child = app.process();
  const closed = await withTimeout(app.close(), 15_000, 'Closing the app').then(
    () => true,
    () => false,
  );
  if (!closed && child.exitCode === null) child.kill('SIGKILL');
}

/** A second start, as a system keyboard shortcut runs it; it hands its arguments to the first. */
function secondStart(profile, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, ['--no-sandbox', ...args], {
      env: profile.env,
      stdio: 'ignore',
    });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`${args.join(' ')} did not exit`));
    }, 30_000);
    child.on('error', reject);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

const clickMenu = (app, id) =>
  app.evaluate(({ Menu }, id) => {
    const item = Menu.getApplicationMenu().getMenuItemById(id);
    if (!item) throw new Error(`Missing menu: ${id}`);
    item.click();
  }, id);

async function screenshot(page, name) {
  if (!artifacts) return;
  await fs.mkdir(artifacts, { recursive: true });
  await page.screenshot({ path: path.join(artifacts, `${name}.png`) }).catch(() => undefined);
}

async function exit(app) {
  const closed = app.waitForEvent('close', { timeout: 30_000 });
  await clickMenu(app, 'exit');
  try {
    await closed;
  } catch (error) {
    // Say why the app is still running (a message box, a window), then stop it so the next
    // checks can start their own copy instead of meeting the single-instance lock.
    const state = await appState(app);
    await closeApp(app);
    throw new Error(`${error.message}; the app showed ${JSON.stringify(state)}`);
  }
}

const latexSource = (page) =>
  page.evaluate(() => document.querySelector('textarea[aria-label="LaTeX source"]')?.value ?? '');

/** Open the snip on the primary display and select the given screen region. */
async function selectOnOverlay(app, bounds) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const sent = await app.evaluate(async ({ BrowserWindow, screen }, bounds) => {
      const display = screen.getPrimaryDisplay().bounds;
      const overlay = BrowserWindow.getAllWindows().find(
        (window) => window.webContents.getURL().includes('overlay.html') && window.isVisible(),
      );
      if (!overlay || overlay.webContents.isLoading()) return false;
      const ready = await overlay.webContents
        .executeJavaScript('Boolean(window.api)')
        .catch(() => false);
      if (!ready) return false;
      await new Promise((resolve) => setTimeout(resolve, 300));
      const region = {
        x: (bounds.x - display.x) / display.width,
        y: (bounds.y - display.y) / display.height,
        width: bounds.width / display.width,
        height: bounds.height / display.height,
      };
      // The app destroys the overlay as soon as it has the selection, and the result of a script
      // in a destroyed window never arrives: send the selection without waiting for a result.
      void overlay.webContents
        .executeJavaScript(`window.api.sendOverlaySelection(${JSON.stringify(region)})`)
        .catch(() => undefined);
      return true;
    }, bounds);
    if (sent) return;
    await delay(200);
  }
  throw new Error('The snip overlay did not open');
}

async function main() {
  assert.ok(require('node:fs').existsSync(executable), `missing ${executable}`);
  const quadratic = (
    await fs.readFile(path.join(root, 'tests/fixtures/mfr/quadratic.png'))
  ).toString('base64');
  const simple = (await fs.readFile(path.join(root, 'tests/fixtures/mfr/simple.png'))).toString(
    'base64',
  );

  // ---------------------------------------------------------------- English desktop
  const english = await desktop('en_US');
  running = 'starting the app on an English desktop';
  let { app, page } = await launch(english);
  try {
    await check(
      'starts in English on an English desktop and shows the first-run guide',
      async () => {
        assert.equal((await page.evaluate(() => window.api.getSettings())).language, 'en');
        await page
          .locator('header')
          .getByRole('button', { name: 'New Snip', exact: true })
          .waitFor();
        await screenshot(page, '1-first-run');
      },
    );

    await check('the menu bar has File, Edit, View and Help', async () => {
      const labels = await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu().items.map((i) => i.label),
      );
      assert.deepEqual(labels, ['File', 'Edit', 'View', 'Help']);
    });

    await check(
      'starting at sign-in writes an XDG autostart entry for this executable',
      async () => {
        await waitForApp(page, async () => (await window.api.getSettings()).launchAtLogin === true);
        const entry = await fs.readFile(english.autostart, 'utf8');
        assert.match(entry, /^\[Desktop Entry\]$/m);
        assert.ok(entry.split('\n').includes(`Exec=${executable} --start-hidden`), entry);
      },
    );

    await check('Settings turns the autostart entry off and on again', async () => {
      await page.evaluate(() => window.api.setSettings({ launchAtLogin: false }));
      await fs.access(english.autostart).then(
        () => assert.fail('the entry should be removed'),
        () => undefined,
      );
      await page.evaluate(() => window.api.setSettings({ launchAtLogin: true }));
      await fs.access(english.autostart);
    });

    await check('the snip hotkey is registered under X11', async () => {
      const status = await page.evaluate(() => window.api.getHotkeyStatus());
      assert.equal(status.registered, true, JSON.stringify(status));
    });

    await check(
      'MFR-1.5 downloads, verifies and loads with the Linux ONNX Runtime',
      async () => {
        // A new profile starts with screen2tex selected; this run exercises MFR-1.5.
        await page.evaluate(() => window.api.setSettings({ ocrEngine: 'mfr' }));
        await withTimeout(
          page.evaluate(() => window.api.downloadMfrModel()),
          600_000,
          'Downloading MFR-1.5',
        );
        // The download call returns once the model is verified and loaded.
        await waitForApp(
          page,
          async () => (await window.api.getEngineStatuses()).mfr.state === 'ready',
          undefined,
          120_000,
        );
      },
      // Longer than the download and the wait together, so their own messages come first.
      13 * 60_000,
    );

    await check('recognizes a formula image', async () => {
      const result = await page.evaluate((image) => window.api.recognize(image), quadratic);
      assert.equal(compact(result.latex), QUADRATIC);
    });

    await check(
      '`openmathpix --snip` from a second start captures the screen and recognizes it',
      async () => {
        const bounds = await app.evaluate(async ({ BrowserWindow, screen, nativeImage }, image) => {
          const display = screen.getPrimaryDisplay().bounds;
          const size = nativeImage.createFromBuffer(Buffer.from(image, 'base64')).getSize();
          const bounds = {
            x: display.x + 120,
            y: display.y + 120,
            width: size.width + 40,
            height: size.height + 40,
          };
          const fixture = new BrowserWindow({
            ...bounds,
            frame: false,
            resizable: false,
            backgroundColor: '#ffffff',
            webPreferences: { sandbox: true },
          });
          fixture.setMenu(null);
          fixture.setAlwaysOnTop(true);
          await fixture.loadURL(
            'data:text/html,' +
              encodeURIComponent(
                `<body style="margin:20px;background:white;overflow:hidden"><img style="display:block" src="data:image/png;base64,${image}"></body>`,
              ),
          );
          fixture.show();
          globalThis.smokeFixture = fixture;
          return fixture.getBounds();
        }, quadratic);
        await delay(500);
        assert.equal(await secondStart(english, ['--snip']), 0);
        await selectOnOverlay(app, {
          x: bounds.x + 8,
          y: bounds.y + 8,
          width: bounds.width - 16,
          height: bounds.height - 16,
        });
        await app.evaluate(() => globalThis.smokeFixture.destroy());
        await waitForApp(
          page,
          () =>
            document.querySelector('textarea[aria-label="LaTeX source"]')?.value.includes('sqrt'),
          undefined,
          60_000,
        );
        assert.equal(compact(await latexSource(page)), QUADRATIC);
        await screenshot(page, '2-snip-result');
      },
    );

    await check('`openmathpix --recognize-clipboard` recognizes the clipboard image', async () => {
      await app.evaluate(({ clipboard, nativeImage }, image) => {
        clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(image, 'base64')));
      }, simple);
      assert.equal(await secondStart(english, ['--recognize-clipboard']), 0);
      await waitForApp(
        page,
        () =>
          document
            .querySelector('textarea[aria-label="LaTeX source"]')
            ?.value.replace(/\s/g, '') === 'x=1',
        undefined,
        60_000,
      );
    });

    await check('copies a formula as an image (MathJax and sharp on Linux)', async () => {
      await page.evaluate(() => window.api.copyFormulaImage('x^2+1'));
      const size = await app.evaluate(({ clipboard }) => clipboard.readImage().getSize());
      assert.ok(size.width > 20 && size.height > 10, JSON.stringify(size));
    });

    await check('File > Exit quits', async () => {
      await exit(app);
      app = undefined;
    });

    await check('a sign-in start stays hidden until the user opens the window', async () => {
      ({ app, page } = await launch(english, ['--start-hidden']));
      await delay(3000);
      assert.equal(
        await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()),
        false,
      );
    });

    await check(
      '`openmathpix --snip` as the first start opens the snip without the window',
      async () => {
        await exit(app);
        ({ app, page } = await launch(english, ['--snip']));
        let opened = false;
        for (const deadline = Date.now() + 30_000; !opened && Date.now() < deadline; ) {
          opened = await app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().some(
              (w) => w.webContents.getURL().includes('overlay.html') && w.isVisible(),
            ),
          );
          if (!opened) await delay(200);
        }
        assert.ok(opened, 'the snip overlay opened');
        await app.evaluate(({ BrowserWindow }) => {
          const overlay = BrowserWindow.getAllWindows().find((w) =>
            w.webContents.getURL().includes('overlay.html'),
          );
          // Cancelling destroys the overlay: do not wait for the script's result (see above).
          void overlay.webContents
            .executeJavaScript('window.api.cancelOverlay()')
            .catch(() => undefined);
        });
        await delay(1000);
        assert.equal(
          await app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().some(
              (w) => w.webContents.getURL().includes('overlay.html') && w.isVisible(),
            ),
          ),
          false,
          'the snip overlay closed',
        );
        assert.equal(
          await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()),
          false,
        );
        await exit(app);
        app = undefined;
      },
    );
  } finally {
    await closeApp(app);
  }

  // ---------------------------------------------------------------- Chinese desktop
  const chinese = await desktop('zh_CN');
  running = 'starting the app on a Chinese desktop';
  ({ app, page } = await launch(chinese));
  try {
    await check('starts in Simplified Chinese on a Chinese desktop', async () => {
      assert.equal((await page.evaluate(() => window.api.getSettings())).language, 'zh-CN');
      const labels = await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu().items.map((i) => i.label),
      );
      assert.deepEqual(labels, ['文件', '编辑', '视图', '帮助']);
      await screenshot(page, '3-chinese');
    });
    await check('a language chosen later in the app is kept', async () => {
      await page.evaluate(() => window.api.setSettings({ language: 'en' }));
      await exit(app);
      ({ app, page } = await launch(chinese));
      assert.equal((await page.evaluate(() => window.api.getSettings())).language, 'en');
      await exit(app);
      app = undefined;
    });
  } finally {
    await closeApp(app);
  }

  const failed = results.filter((result) => !result.ok);
  console.log(`\n${results.length - failed.length}/${results.length} Linux checks passed`);
  process.exitCode = failed.length ? 1 : 0;
}

main()
  .catch((error) => {
    console.log(
      `::error title=Linux smoke test::${String(error && error.stack ? error.stack : error).replace(/\r?\n/g, ' ')}`,
    );
    process.exitCode = 1;
  })
  // The checks are over. A leftover handle (a call that never returned, a pipe held by a
  // process that outlived its app) must not keep this script waiting for the 20 minute limit.
  .finally(() => setTimeout(() => process.exit(), 5000).unref());
