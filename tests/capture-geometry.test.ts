import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  captureSizes,
  macSnipGeometry,
  nativeSize,
  normalizedCropBounds,
  overlayWindowOptions,
  sameDisplayLayout,
} from '../src/main/capture-geometry';
import type { SnipSelection } from '../src/shared/types';

test('Windows overlays use exact display bounds without a resize frame or fullscreen', () => {
  // A 175% laptop panel left of the primary display, as reported by Electron.
  const bounds = { x: -1349, y: 0, width: 1349, height: 938 };
  const options = overlayWindowOptions(bounds, 'win32');
  assert.deepEqual(
    { x: options.x, y: options.y, width: options.width, height: options.height },
    bounds,
  );
  // WS_THICKFRAME's invisible border and a hidden fullscreen window both left the
  // right/bottom edges uncovered and squashed the screenshot.
  assert.equal(options.thickFrame, false);
  assert.equal(options.fullscreen, false);
  assert.equal(options.frame, false);
  assert.equal(options.alwaysOnTop, true);
});

test('each display is captured at its own resolution, never upscaled to the largest one', () => {
  const primary = { size: { width: 1920, height: 1080 }, scaleFactor: 1 };
  const laptop = { size: { width: 1349, height: 938 }, scaleFactor: 1.75 };
  assert.deepEqual(nativeSize(laptop), { width: 2361, height: 1642 });
  assert.deepEqual(captureSizes([primary, laptop]), [
    { width: 1920, height: 1080 },
    { width: 2361, height: 1642 },
  ]);
  // Identical displays share one request.
  assert.deepEqual(captureSizes([primary, { ...primary }]), [{ width: 1920, height: 1080 }]);
});

test('Linux fullscreen and macOS rectangular overlay options stay platform-specific', () => {
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 };
  assert.equal(overlayWindowOptions(bounds, 'linux').fullscreen, true);
  const mac = overlayWindowOptions(bounds, 'darwin');
  assert.equal(mac.fullscreen, false);
  assert.equal(mac.simpleFullscreen, false);
  assert.equal(mac.roundedCorners, false);
  assert.equal(mac.type, undefined);
});

test('macOS snip geometry removes only the menu bar and keeps the Dock selectable', () => {
  assert.deepEqual(
    macSnipGeometry(
      {
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 72, y: 24, width: 1368, height: 840 },
        scaleFactor: 2,
      },
      { width: 2880, height: 1800 },
    ),
    {
      overlayBounds: { x: 0, y: 24, width: 1440, height: 876 },
      imageCropBounds: { x: 0, y: 48, width: 2880, height: 1752 },
    },
  );
});

test('macOS snip geometry handles negative display origins and invalid geometry', () => {
  assert.deepEqual(
    macSnipGeometry(
      {
        bounds: { x: -1440, y: 0, width: 1440, height: 900 },
        workArea: { x: -1440, y: 24, width: 1440, height: 840 },
        scaleFactor: 1,
      },
      { width: 1440, height: 900 },
    ),
    {
      overlayBounds: { x: -1440, y: 24, width: 1440, height: 876 },
      imageCropBounds: { x: 0, y: 24, width: 1440, height: 876 },
    },
  );
  assert.equal(
    macSnipGeometry(
      {
        bounds: { x: 0, y: 0, width: 1440, height: 900 },
        workArea: { x: 0, y: 24, width: 1440, height: 840 },
        scaleFactor: 0,
      },
      { width: 1440, height: 900 },
    ),
    null,
  );
});

test('display layout comparison detects added, removed, and reconfigured displays', () => {
  const first = {
    id: 1,
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    workArea: { x: 0, y: 24, width: 1440, height: 840 },
    size: { width: 2880, height: 1800 },
    scaleFactor: 2,
    rotation: 0,
  };
  const second = {
    id: 2,
    bounds: { x: 1440, y: 0, width: 1920, height: 1080 },
    workArea: { x: 1440, y: 24, width: 1920, height: 1020 },
    size: { width: 1920, height: 1080 },
    scaleFactor: 1,
    rotation: 0,
  };

  assert.equal(sameDisplayLayout([first, second], [{ ...second }, { ...first }]), true);
  assert.equal(sameDisplayLayout([first], [first, second]), false);
  assert.equal(sameDisplayLayout([first, second], [first]), false);
  assert.equal(
    sameDisplayLayout([first], [{ ...first, workArea: { ...first.workArea, y: 0 } }]),
    false,
  );
  assert.equal(
    sameDisplayLayout([first], [{ ...first, size: { ...first.size, width: 1440 } }]),
    false,
  );
});

test('normalized crop uses actual image resolution independently of display DPI', () => {
  const selection = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
  assert.deepEqual(normalizedCropBounds(selection, { width: 1920, height: 1080 }), {
    x: 480,
    y: 270,
    width: 960,
    height: 540,
  });
  assert.deepEqual(normalizedCropBounds(selection, { width: 3840, height: 2160 }), {
    x: 960,
    y: 540,
    width: 1920,
    height: 1080,
  });
});

test('crop clips the right and bottom boundaries to the image', () => {
  assert.deepEqual(
    normalizedCropBounds({ x: 0.9, y: 0.8, width: 0.2, height: 0.4 }, { width: 1000, height: 500 }),
    { x: 900, y: 400, width: 100, height: 100 },
  );
});

test('crop rounds endpoints rather than accumulating rounding error', () => {
  assert.deepEqual(
    normalizedCropBounds(
      { x: 0.105, y: 0.105, width: 0.105, height: 0.105 },
      { width: 100, height: 100 },
    ),
    { x: 11, y: 11, width: 10, height: 10 },
  );
});

test('full-screen selection preserves all pixels', () => {
  assert.deepEqual(
    normalizedCropBounds({ x: 0, y: 0, width: 1, height: 1 }, { width: 1365, height: 767 }),
    { x: 0, y: 0, width: 1365, height: 767 },
  );
});

test('malformed, out-of-range and non-finite selection coordinates are rejected', () => {
  const valid = { x: 0, y: 0, width: 0.5, height: 0.5 };
  const invalid = [
    null,
    {},
    { ...valid, x: -0.1 },
    { ...valid, y: 1 },
    { ...valid, width: -1 },
    { ...valid, height: 0 },
    { ...valid, width: 1.1 },
    { ...valid, x: NaN },
    { ...valid, height: Infinity },
    { ...valid, x: '0' },
  ];
  for (const selection of invalid) {
    assert.equal(
      normalizedCropBounds(selection as SnipSelection, {
        width: 100,
        height: 100,
      }),
      null,
    );
  }
});

test('empty and tiny images or selections never reach nativeImage.crop', () => {
  const selection = { x: 0, y: 0, width: 1, height: 1 };
  assert.equal(normalizedCropBounds(selection, { width: 0, height: 100 }), null);
  assert.equal(normalizedCropBounds(selection, { width: 100, height: 4 }), null);
  assert.equal(
    normalizedCropBounds({ ...selection, width: 0.01 }, { width: 100, height: 100 }),
    null,
  );
  assert.equal(normalizedCropBounds(selection, { width: NaN, height: 100 }), null);
});
