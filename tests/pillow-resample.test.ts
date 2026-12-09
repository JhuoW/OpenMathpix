import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pythonRound, reduce, resizeBilinear, rgbToGray } from '../src/services/pillow-resample';

interface PillowCase {
  op: 'resize' | 'reduce' | 'gray';
  width: number;
  height: number;
  outWidth?: number;
  outHeight?: number;
  factor?: number;
  input: string;
  output: string;
}

// Pillow's own results, written by scripts/screen2tex/pillow-fixtures.py.
const fixture = JSON.parse(readFileSync('tests/fixtures/screen2tex/pillow.json', 'utf8')) as {
  pillow: string;
  cases: PillowCase[];
  round: [number, number][];
};
const bytes = (value: string) => new Uint8Array(Buffer.from(value, 'base64'));
const named = (item: PillowCase) =>
  `${item.op} ${item.width}x${item.height}` +
  (item.op === 'resize' ? ` to ${item.outWidth}x${item.outHeight}` : '') +
  (item.op === 'reduce' ? ` by ${item.factor}` : '');

test('the fixture holds every operation the screen2tex preprocessing uses', () => {
  // The version the reference runtime pins. Pillow 12 changed the order of the resize passes.
  assert.equal(fixture.pillow, '13.0.0');
  for (const op of ['resize', 'reduce', 'gray']) {
    assert.ok(fixture.cases.some((item) => item.op === op));
  }
  // Both pass orders: the vertical pass comes first when the height shrinks by more than
  // twice what the width does.
  const verticalFirst = (item: PillowCase) =>
    item.height - item.outHeight! > 0 &&
    item.height - item.outHeight! > (item.width - item.outWidth!) * 2;
  const resizes = fixture.cases.filter(({ op }) => op === 'resize');
  assert.ok(resizes.filter(verticalFirst).length >= 3);
  assert.ok(resizes.filter((item) => !verticalFirst(item)).length >= 3);
});

test('bilinear resizing matches Pillow pixel for pixel, enlarging and shrinking', () => {
  for (const item of fixture.cases.filter(({ op }) => op === 'resize')) {
    const source = { data: bytes(item.input), width: item.width, height: item.height };
    const resized = resizeBilinear(source, item.outWidth!, item.outHeight!);
    assert.equal(resized.width, item.outWidth, named(item));
    assert.equal(resized.height, item.outHeight, named(item));
    assert.deepEqual(resized.data, bytes(item.output), named(item));
    assert.notEqual(resized.data, source.data, 'an unchanged size still returns a copy');
  }
  assert.throws(() => resizeBilinear({ data: new Uint8Array(1), width: 1, height: 1 }, 0, 1));
});

test('reduce matches Pillow, including the partial blocks of the last column and row', () => {
  for (const item of fixture.cases.filter(({ op }) => op === 'reduce')) {
    const reduced = reduce(
      { data: bytes(item.input), width: item.width, height: item.height },
      item.factor!,
    );
    assert.equal(reduced.width, item.outWidth, named(item));
    assert.equal(reduced.height, item.outHeight, named(item));
    assert.deepEqual(reduced.data, bytes(item.output), named(item));
  }
  const source = { data: Uint8Array.of(1, 2, 3, 4), width: 2, height: 2 };
  assert.deepEqual(reduce(source, 1).data, source.data);
  assert.throws(() => reduce(source, 0));
  assert.throws(() => reduce(source, 1.5));
});

test('grayscale uses the integer weights of Pillow, not rounded floating point', () => {
  for (const item of fixture.cases.filter(({ op }) => op === 'gray')) {
    const gray = rgbToGray(bytes(item.input), item.width, item.height);
    assert.deepEqual(gray.data, bytes(item.output), named(item));
  }
  // 0.299 R + 0.587 G + 0.114 B is 125.499 here and rounds to 125; Pillow's integers give 126.
  assert.equal(Math.round(0.299 * 0 + 0.587 * 207 + 0.114 * 35), 125);
  assert.deepEqual(Array.from(rgbToGray(Uint8Array.of(0, 207, 35), 1, 1).data), [126]);
  assert.deepEqual(
    Array.from(rgbToGray(Uint8Array.of(255, 255, 255, 0, 0, 0), 2, 1).data),
    [255, 0],
  );
});

test('rounding follows Python: a half goes to the even neighbour', () => {
  for (const [value, rounded] of fixture.round)
    assert.equal(pythonRound(value), rounded, `${value}`);
  assert.equal(pythonRound(0.5), 0);
  assert.equal(pythonRound(1.5), 2);
  assert.equal(pythonRound(2.5), 2);
  assert.equal(Math.round(2.5), 3, 'JavaScript rounds halves up, which is why this exists');
});
