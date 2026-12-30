import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  hasPendingCaptureSourceRequests,
  waitForCaptureSources,
} from '../src/main/capture-sources';

test('a timed-out native source request remains tracked until it settles', async () => {
  const started = Date.now();
  let resolveSources!: (sources: string[]) => void;
  const request = new Promise<string[]>((resolve) => (resolveSources = resolve));
  const sources = await waitForCaptureSources(request, 10, new AbortController().signal);
  assert.equal(sources, undefined);
  assert.ok(Date.now() - started < 1000);
  assert.equal(hasPendingCaptureSourceRequests(), true);
  resolveSources([]);
  await request;
  await Promise.resolve();
  assert.equal(hasPendingCaptureSourceRequests(), false);
});

test('cancelling a display match releases a pending source request immediately', async () => {
  const controller = new AbortController();
  let resolveSources!: (sources: string[]) => void;
  const request = new Promise<string[]>((resolve) => (resolveSources = resolve));
  const waiting = waitForCaptureSources(request, 5000, controller.signal);
  controller.abort();
  assert.equal(await waiting, undefined);
  assert.equal(hasPendingCaptureSourceRequests(), true);
  resolveSources([]);
  await request;
  await Promise.resolve();
  assert.equal(hasPendingCaptureSourceRequests(), false);
});
