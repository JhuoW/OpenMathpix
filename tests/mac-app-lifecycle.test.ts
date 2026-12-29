import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldBackgroundMacQuit } from '../src/main/mac-app-lifecycle';

test('ordinary macOS Quit requests keep the tray app alive', () => {
  assert.equal(
    shouldBackgroundMacQuit({
      platform: 'darwin',
      explicitExit: false,
      restarting: false,
      installingUpdate: false,
    }),
    true,
  );
});

test('explicit Exit, restart, and update install still terminate the macOS app', () => {
  for (const state of [
    { explicitExit: true, restarting: false, installingUpdate: false },
    { explicitExit: false, restarting: true, installingUpdate: false },
    { explicitExit: false, restarting: false, installingUpdate: true },
  ]) {
    assert.equal(shouldBackgroundMacQuit({ platform: 'darwin', ...state }), false);
  }
});

test('a macOS Screen Recording permission restart is not converted into a tray hide', () => {
  assert.equal(
    shouldBackgroundMacQuit({
      platform: 'darwin',
      explicitExit: false,
      restarting: false,
      installingUpdate: false,
      screenPermissionRestart: true,
    }),
    false,
  );
});

test('Windows and Linux quit behavior is unchanged', () => {
  for (const platform of ['win32', 'linux']) {
    assert.equal(
      shouldBackgroundMacQuit({
        platform,
        explicitExit: false,
        restarting: false,
        installingUpdate: false,
      }),
      false,
    );
  }
});
