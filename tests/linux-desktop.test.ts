import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  assignDisplayIds,
  autostartEntry,
  autostartFile,
  desktopExecArgument,
  languageForLocales,
  launchTarget,
  linuxCommand,
  setAutostart,
  syncAutostart,
  syncedAutostartEntry,
  withDisplayIds,
} from '../src/main/linux-desktop';

test('Linux command-line actions for system keyboard shortcuts', () => {
  assert.equal(linuxCommand(['/opt/OpenMathpix/openmathpix', '--snip']), 'snip');
  assert.equal(linuxCommand(['openmathpix', '--recognize-clipboard']), 'recognize-clipboard');
  assert.equal(linuxCommand(['openmathpix', '--start-hidden']), undefined);
  assert.equal(linuxCommand(['openmathpix', '--snipping']), undefined);
});

test('the first Linux start follows the first preferred language with a translation', () => {
  assert.equal(languageForLocales(['zh-CN', 'en-US']), 'zh-CN');
  assert.equal(languageForLocales(['zh_TW']), 'zh-CN');
  assert.equal(languageForLocales(['zh']), 'zh-CN');
  assert.equal(languageForLocales(['en-GB', 'zh-CN']), 'en');
  assert.equal(languageForLocales(['de-DE', 'zh-CN']), 'zh-CN');
  assert.equal(languageForLocales(['fr-FR']), 'en');
  assert.equal(languageForLocales(['zu-ZA', 'zhx']), 'en');
  assert.equal(languageForLocales([]), 'en');
});

test('autostart entry location follows XDG_CONFIG_HOME', () => {
  assert.equal(
    autostartFile({ XDG_CONFIG_HOME: '/home/u/cfg' }, '/home/u'),
    path.join('/home/u/cfg', 'autostart', 'openmathpix.desktop'),
  );
  assert.equal(
    autostartFile({}, '/home/u'),
    path.join('/home/u', '.config', 'autostart', 'openmathpix.desktop'),
  );
  // A relative XDG_CONFIG_HOME is invalid by the specification and ignored.
  assert.equal(
    autostartFile({ XDG_CONFIG_HOME: 'cfg' }, '/home/u'),
    path.join('/home/u', '.config', 'autostart', 'openmathpix.desktop'),
  );
});

test('an AppImage starts at sign-in from its own file, other packages from the executable', () => {
  assert.equal(
    launchTarget({ APPIMAGE: '/home/u/Apps/OpenMathpix.AppImage' }, '/tmp/.mount_x/openmathpix'),
    '/home/u/Apps/OpenMathpix.AppImage',
  );
  assert.equal(launchTarget({}, '/opt/OpenMathpix/openmathpix'), '/opt/OpenMathpix/openmathpix');
});

test('desktop entry Exec arguments are quoted and escaped as the specification requires', () => {
  assert.equal(desktopExecArgument('/opt/OpenMathpix/openmathpix'), '/opt/OpenMathpix/openmathpix');
  assert.equal(desktopExecArgument('/home/u/My Apps/a.AppImage'), '"/home/u/My Apps/a.AppImage"');
  assert.equal(desktopExecArgument('/home/u/100%/a'), '/home/u/100%%/a');
  assert.equal(desktopExecArgument('/home/u/$x/"a"'), '"/home/u/\\\\$x/\\\\"a\\\\""');
  assert.equal(desktopExecArgument('/home/u/a\\b'), '"/home/u/a\\\\\\\\b"');
  assert.throws(() => desktopExecArgument('/home/u/a\nb'), /line break/);
});

test('autostart entry starts the app hidden in the notification area', () => {
  const entry = autostartEntry('/opt/OpenMathpix/openmathpix', '--start-hidden');
  assert.match(entry, /^\[Desktop Entry\]\n/);
  assert.match(entry, /^Type=Application$/m);
  assert.match(entry, /^Exec=\/opt\/OpenMathpix\/openmathpix --start-hidden$/m);
  assert.match(entry, /^X-GNOME-Autostart-enabled=true$/m);
});

test('startup keeps the user changes to the entry and follows a moved AppImage', () => {
  const target = '/home/u/Apps/OpenMathpix.AppImage';
  const fresh = syncedAutostartEntry(undefined, target, '--start-hidden');
  assert.equal(fresh, autostartEntry(target, '--start-hidden'));
  // Unchanged: nothing to write.
  assert.equal(syncedAutostartEntry(fresh, target, '--start-hidden'), fresh);
  // Turned off in Startup Applications: the desktop's own key stays.
  const disabled = fresh.replace(
    'X-GNOME-Autostart-enabled=true',
    'X-GNOME-Autostart-enabled=false',
  );
  assert.equal(syncedAutostartEntry(disabled, target, '--start-hidden'), disabled);
  // The AppImage moved: only the Exec line changes.
  const moved = syncedAutostartEntry(disabled, '/home/u/OpenMathpix.AppImage', '--start-hidden');
  assert.match(moved, /^Exec=\/home\/u\/OpenMathpix\.AppImage --start-hidden$/m);
  assert.match(moved, /^X-GNOME-Autostart-enabled=false$/m);
});

test('autostart files are written, kept and removed as Settings and startup require', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'openmathpix-autostart-'));
  try {
    const location = {
      file: autostartFile({}, home),
      target: '/opt/OpenMathpix/openmathpix',
      startHiddenArg: '--start-hidden',
    };
    syncAutostart(location, true);
    assert.equal(
      fs.readFileSync(location.file, 'utf8'),
      autostartEntry(location.target, '--start-hidden'),
    );
    const disabled = fs.readFileSync(location.file, 'utf8') + 'Hidden=true\n';
    fs.writeFileSync(location.file, disabled);
    syncAutostart(location, true);
    assert.equal(
      fs.readFileSync(location.file, 'utf8'),
      disabled,
      'a user change survives startup',
    );
    setAutostart(location, true);
    assert.doesNotMatch(
      fs.readFileSync(location.file, 'utf8'),
      /Hidden=true/,
      'turning it on re-enables',
    );
    setAutostart(location, false);
    assert.equal(fs.existsSync(location.file), false);
    syncAutostart(location, false);
    assert.equal(fs.existsSync(location.file), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('Linux captures without a display id are matched to displays', async () => {
  const displays = [{ id: 11 }, { id: 22 }];
  const byOrder = [{ display_id: '' }, { display_id: '' }];
  assignDisplayIds(displays, byOrder, 22);
  assert.deepEqual(byOrder, [{ display_id: '11' }, { display_id: '22' }]);

  const shared = [{ display_id: '' }];
  assignDisplayIds(displays, shared, 22);
  assert.deepEqual(shared, [{ display_id: '22' }], 'the one shared screen is under the pointer');

  const known = [{ display_id: '22' }, { display_id: '' }];
  assignDisplayIds(displays, known, 11);
  assert.deepEqual(known, [{ display_id: '22' }, { display_id: '' }], 'Chromium ids are kept');

  const getSources = withDisplayIds(
    async (options: { types: string[] }) => options.types.map(() => ({ display_id: '' })),
    () => [{ id: 7 }],
    () => 7,
  );
  assert.deepEqual(await getSources({ types: ['screen'] }), [{ display_id: '7' }]);
});
