import assert from 'node:assert/strict';
import { test } from 'node:test';
import { supportsNativeLoginItem } from '../src/main/login-item-policy';

test('native login items are supported by packaged macOS and Windows apps only', () => {
  assert.equal(supportsNativeLoginItem('darwin', true), true);
  assert.equal(supportsNativeLoginItem('win32', true), true);
  assert.equal(supportsNativeLoginItem('linux', true), false);
  assert.equal(supportsNativeLoginItem('darwin', false), false);
  assert.equal(supportsNativeLoginItem('win32', false), false);
});
