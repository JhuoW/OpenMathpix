import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getScreenSources, macScreenCaptureFailureMessage } from '../src/main/capture-permission';
import {
  isScreenCapturePermissionError,
  SCREEN_CAPTURE_PERMISSION_ERROR,
} from '../src/shared/errors';

test('the first macOS capture request gives recovery guidance when no prompt or source appears', async () => {
  let requests = 0;
  await assert.rejects(
    getScreenSources(
      'darwin',
      () => 'not-determined',
      async () => {
        requests += 1;
        return [];
      },
    ),
    { message: SCREEN_CAPTURE_PERMISSION_ERROR },
  );
  assert.equal(requests, 1);
});

test('a rejected first macOS capture request explains how to grant access manually', async () => {
  await assert.rejects(
    getScreenSources(
      'darwin',
      () => 'not-determined',
      async () => {
        throw new Error('Screen capture request failed.');
      },
    ),
    { message: SCREEN_CAPTURE_PERMISSION_ERROR },
  );
});

test('denied or restricted macOS access is checked before requesting a capture', async () => {
  for (const status of ['denied', 'restricted'] as const) {
    let requests = 0;
    await assert.rejects(
      getScreenSources(
        'darwin',
        () => status,
        async () => {
          requests += 1;
          return ['screen'];
        },
      ),
      { message: SCREEN_CAPTURE_PERMISSION_ERROR },
    );
    assert.equal(requests, 0);
  }
});

test('a non-empty source list is rejected until macOS confirms permission', async () => {
  let requests = 0;
  await assert.rejects(
    getScreenSources(
      'darwin',
      () => 'not-determined',
      async () => {
        requests += 1;
        return ['screen'];
      },
    ),
    { message: SCREEN_CAPTURE_PERMISSION_ERROR },
  );
  assert.equal(requests, 1);
});

test('granting access is rechecked and a fresh app launch can capture successfully', async () => {
  let status: 'not-determined' | 'granted' = 'not-determined';
  await assert.rejects(
    getScreenSources(
      'darwin',
      () => status,
      async () => {
        status = 'granted';
        return [];
      },
    ),
    { message: SCREEN_CAPTURE_PERMISSION_ERROR },
  );

  let requests = 0;
  const sources = await getScreenSources(
    'darwin',
    () => status,
    async () => {
      requests += 1;
      return ['screen'];
    },
  );
  assert.deepEqual(sources, ['screen']);
  assert.equal(requests, 1);
});

test('access changes are observed on the next snip instead of using a cached denial', async () => {
  let status: 'denied' | 'granted' = 'denied';
  await assert.rejects(
    getScreenSources(
      'darwin',
      () => status,
      async () => ['screen'],
    ),
    { message: SCREEN_CAPTURE_PERMISSION_ERROR },
  );

  status = 'granted';
  assert.deepEqual(
    await getScreenSources(
      'darwin',
      () => status,
      async () => ['screen'],
    ),
    ['screen'],
  );
});

test('Windows and Linux capture paths do not query macOS permission state', async () => {
  for (const platform of ['win32', 'linux']) {
    const sources = await getScreenSources(
      platform,
      () => {
        throw new Error('Permission status must not be queried off macOS.');
      },
      async () => ['screen'],
    );
    assert.deepEqual(sources, ['screen']);
  }

  await assert.rejects(
    getScreenSources(
      'darwin',
      () => 'granted',
      async () => {
        throw new Error('Capture device failed.');
      },
    ),
    { message: 'Capture device failed.' },
  );
});

test('screen permission failures are recognized by stable code, including wrapped IPC errors', () => {
  assert.equal(isScreenCapturePermissionError(SCREEN_CAPTURE_PERMISSION_ERROR), true);
  assert.equal(
    isScreenCapturePermissionError(
      `Error invoking remote method 'snip:start': Error: ${SCREEN_CAPTURE_PERMISSION_ERROR}`,
    ),
    true,
  );
  assert.equal(isScreenCapturePermissionError('Unable to capture a display.'), false);
});

test('an empty macOS capture only reports a permission problem when access is not granted', () => {
  assert.equal(macScreenCaptureFailureMessage('denied'), SCREEN_CAPTURE_PERMISSION_ERROR);
  assert.equal(
    macScreenCaptureFailureMessage('granted'),
    'Unable to capture a display. Check screen recording permissions and try again.',
  );
});
