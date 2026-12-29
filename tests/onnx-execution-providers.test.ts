import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executionProvidersFor } from '../src/services/onnx-execution-providers';

test('macOS uses CoreML when the installed ONNX Runtime provides it, with CPU fallback', () => {
  assert.deepEqual(executionProvidersFor('darwin', [{ name: 'cpu' }, { name: 'coreml' }]), [
    { name: 'coreml', coreMlFlags: 0x008 },
    'cpu',
  ]);
});

test('other platforms and runtimes without CoreML remain on CPU', () => {
  assert.deepEqual(executionProvidersFor('darwin', [{ name: 'cpu' }]), ['cpu']);
  assert.deepEqual(executionProvidersFor('win32', [{ name: 'coreml' }]), ['cpu']);
});
