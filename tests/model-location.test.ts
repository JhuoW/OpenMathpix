import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import {
  appInstallationDirectory,
  assertModelOutsideAppInstallation,
  assertModelOutsideInstallation,
  checkModelPathForRemoval,
  modelRemovalPlan,
} from '../src/main/model-location';

test('model storage cannot live in the installation tree removed during upgrades', () => {
  const install = path.resolve('installation/OpenMathpix');
  for (const directory of [
    install,
    path.join(install, 'models', 'texteller'),
    path.join(install, 'data', '..', 'models'),
  ]) {
    assert.throws(
      () => assertModelOutsideInstallation(directory, install),
      /outside.*installation/,
    );
  }
  if (process.platform === 'win32') {
    assert.throws(() => assertModelOutsideInstallation(install.toUpperCase(), install), /outside/);
  }
  assert.doesNotThrow(() => assertModelOutsideInstallation(`${install}-models`, install));
  assert.doesNotThrow(() => assertModelOutsideInstallation(path.dirname(install), install));
  assert.doesNotThrow(() =>
    assertModelOutsideInstallation(path.resolve('user-data/models'), install),
  );
});

test('macOS model protection uses the app bundle root rather than Contents/MacOS', () => {
  const executable = path.join(
    process.cwd(),
    'OpenMathpix.app',
    'Contents',
    'MacOS',
    'OpenMathpix',
  );
  const installation = appInstallationDirectory('darwin', executable);
  assert.equal(installation, path.join(process.cwd(), 'OpenMathpix.app'));
  assert.throws(
    () =>
      assertModelOutsideInstallation(
        path.join(installation, 'Contents', 'Resources', 'models'),
        installation,
      ),
    /outside.*installation/,
  );
  assert.doesNotThrow(() =>
    assertModelOutsideInstallation(path.join(process.cwd(), 'models'), installation),
  );
});

test('an existing model download path inside the macOS app bundle is rejected', () => {
  const executable = path.join(
    process.cwd(),
    'OpenMathpix.app',
    'Contents',
    'MacOS',
    'OpenMathpix',
  );
  const installation = appInstallationDirectory('darwin', executable);
  const downloadDirectory = path.join(
    installation,
    'Contents',
    'Resources',
    'models',
    'screen2tex',
  );

  assert.throws(
    () => assertModelOutsideAppInstallation(downloadDirectory, true, 'darwin', executable),
    /outside.*installation/,
  );
});

test('model paths through symlinks into the macOS app bundle are rejected', async (t: TestContext) => {
  const root = await mkdtemp(path.join(await realpath(tmpdir()), 'openmathpix-model-location-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const installation = path.join(root, 'OpenMathpix.app');
  const executable = path.join(installation, 'Contents', 'MacOS', 'OpenMathpix');
  const model = path.join(installation, 'Contents', 'Resources', 'models', 'screen2tex');
  const importedAlias = path.join(root, 'imported-model');
  const downloadAlias = path.join(root, 'download-root');
  const danglingAlias = path.join(root, 'dangling-download-root');
  await mkdir(model, { recursive: true });
  await symlink(model, importedAlias, process.platform === 'win32' ? 'junction' : 'dir');
  await symlink(installation, downloadAlias, process.platform === 'win32' ? 'junction' : 'dir');
  // realpath reports ENOENT for a dangling alias, but it must still resolve inside the bundle.
  await symlink(
    path.join(installation, 'Contents', 'Resources', 'not-yet-created'),
    danglingAlias,
    process.platform === 'win32' ? 'junction' : 'dir',
  );

  assert.throws(
    () => assertModelOutsideAppInstallation(importedAlias, true, 'darwin', executable),
    /outside.*installation/,
  );
  const notYetCreatedDownload = path.join(
    downloadAlias,
    'Contents',
    'Resources',
    'models',
    'texteller',
  );
  assert.throws(
    () => assertModelOutsideAppInstallation(notYetCreatedDownload, true, 'darwin', executable),
    /outside.*installation/,
  );
  assert.equal(existsSync(notYetCreatedDownload), false);
  const danglingDownload = path.join(danglingAlias, 'models', 'mfr-1.5');
  assert.throws(
    () => assertModelOutsideAppInstallation(danglingDownload, true, 'darwin', executable),
    /outside.*installation/,
  );
  assert.equal(existsSync(danglingDownload), false);
});

test('an unreadable saved model path is never considered safe to delete', () => {
  const executable = path.join(
    process.cwd(),
    'OpenMathpix.app',
    'Contents',
    'MacOS',
    'OpenMathpix',
  );
  const invalidPath = `${path.join(process.cwd(), 'external-model')}\0invalid`;
  const result = checkModelPathForRemoval(invalidPath, true, 'darwin', executable);
  assert.equal(result.safe, false);
  assert.ok(result.error);
  const fallbackDirectory = path.join(process.cwd(), 'user-data', 'models');
  const removal = modelRemovalPlan(invalidPath, fallbackDirectory, true, 'darwin', executable);
  assert.equal(removal.directory, fallbackDirectory);
  assert.equal(removal.removeFiles, false);
  assert.ok(removal.error);
});
