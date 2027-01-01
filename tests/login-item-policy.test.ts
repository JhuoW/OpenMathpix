import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isLoginItemStart,
  loginAtLoginAfterFailure,
  supportsNativeLoginItem,
  syncedLoginAtLoginSetting,
} from '../src/main/login-item-policy';

test('native login items are supported by packaged macOS and Windows apps only', () => {
  assert.equal(supportsNativeLoginItem('darwin', true), true);
  assert.equal(supportsNativeLoginItem('win32', true), true);
  assert.equal(supportsNativeLoginItem('linux', true), false);
  assert.equal(supportsNativeLoginItem('darwin', false), false);
  assert.equal(supportsNativeLoginItem('win32', false), false);
});

test('login-item starts stay hidden across Windows, Linux, and macOS', () => {
  assert.equal(isLoginItemStart('win32', true, false), true);
  assert.equal(isLoginItemStart('linux', true, false), true);
  assert.equal(isLoginItemStart('darwin', false, true), true);
  assert.equal(isLoginItemStart('darwin', false, false), false);
  assert.equal(isLoginItemStart('win32', false, true), false);
});

test('macOS Login Items wins over the saved preference at startup', () => {
  assert.equal(syncedLoginAtLoginSetting('darwin', true, false), false);
  assert.equal(syncedLoginAtLoginSetting('darwin', false, true), true);
  assert.equal(syncedLoginAtLoginSetting('win32', true, false), true);
});

test('failed login-item changes retain the state macOS still reports', () => {
  assert.equal(loginAtLoginAfterFailure(true, true), true);
  assert.equal(loginAtLoginAfterFailure(false, false), false);
  assert.equal(loginAtLoginAfterFailure(true), true);
});
