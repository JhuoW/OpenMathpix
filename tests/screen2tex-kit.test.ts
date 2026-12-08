import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { SCREEN2TEX_FILES, SCREEN2TEX_REVISION } from '../src/services/screen2tex-model';

// The helpers behind scripts/screen2tex/parity.cjs and latency.cjs.
type Group = 'typeset' | 'handwritten' | 'photo';
interface KitItem {
  id: string;
  file: string;
  name: string;
  format: 'png' | 'jpeg';
  bytes: Buffer;
  reference: string;
  row: Record<string, unknown>;
  group?: Group;
}
const loadScript = createRequire(path.resolve('package.json'));
const kit = loadScript('./scripts/screen2tex/kit.cjs') as {
  REVISION: string;
  MODEL_FILES: { name: string; size: number; sha256: string }[];
  GROUP_PATTERNS: Record<Group, RegExp>;
  readOptions(argv: string[], spec: Record<string, 'value' | 'flag'>): Record<string, unknown>;
  wholeNumber(value: unknown, name: string, minimum: number): number;
  verifyModel(modelDir: string): void;
  readKit(kitDir: string, options?: { imageKey?: string; limit?: number }): KitItem[];
  groupOf(label: unknown, format: string): Group | undefined;
  assignGroups(
    items: KitItem[],
    options?: { groupKey?: string; patterns?: Record<Group, RegExp> },
  ): string;
  percentile(values: number[], percent: number): number;
  summarize(values: number[]): Record<'calls' | 'p50' | 'p95' | 'p99' | 'mean' | 'max', number>;
  systemInfo(): Record<string, unknown>;
  systemLines(info: Record<string, unknown>): string[];
};

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const JPEG = Buffer.from('ffd8ffe000104a46494600010100', 'hex');

/** A kit folder with the given images and items.jsonl lines, removed after the test. */
function makeKit(t: TestContext, images: Record<string, Buffer>, rows: unknown[]): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'openmathpix-kit-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const [name, bytes] of Object.entries(images)) {
    const file = path.join(directory, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  const lines = rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row)));
  writeFileSync(path.join(directory, 'items.jsonl'), `${lines.join('\n')}\n\n`);
  return directory;
}

test('the benchmark scripts check the same model files as the app downloads', () => {
  assert.equal(kit.REVISION, SCREEN2TEX_REVISION);
  assert.deepEqual(
    kit.MODEL_FILES,
    SCREEN2TEX_FILES.map(({ name, size, sha256 }) => ({ name, size, sha256 })),
  );
  assert.throws(() => kit.verifyModel('tests/fixtures/mfr'), /encoder\.int8\.onnx is missing/);
});

test('a model folder with a changed file is refused before anything is compared', (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'openmathpix-kit-model-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const file of kit.MODEL_FILES) writeFileSync(path.join(directory, file.name), 'changed');
  assert.throws(() => kit.verifyModel(directory), /encoder\.int8\.onnx in .* is not the file of/);
});

test('script options take a value or stand alone, and unknown ones are refused', () => {
  const spec = { kit: 'value', limit: 'value', verbose: 'flag' } as const;
  assert.deepEqual(kit.readOptions(['--kit', 'a b', '--verbose', '--limit', '5'], spec), {
    kit: 'a b',
    verbose: true,
    limit: '5',
  });
  assert.throws(() => kit.readOptions(['--kits', 'x'], spec), /Unknown option: --kits/);
  assert.throws(() => kit.readOptions(['kit'], spec), /Unknown option: kit/);
  assert.throws(() => kit.readOptions(['--kit'], spec), /--kit needs a value/);
  assert.equal(kit.wholeNumber('20', 'warmup', 0), 20);
  assert.equal(kit.wholeNumber(0, 'warmup', 0), 0);
  for (const value of ['0', '1.5', 'x', '-3']) {
    assert.throws(() => kit.wholeNumber(value, 'passes', 1), /--passes must be a whole number/);
  }
});

test('kit items keep their reference output and find their image in memory', (t) => {
  const directory = makeKit(
    t,
    { 'images/a.png': PNG, 'images/b.jpg': JPEG, 'images/0007.png': PNG, 'images/d.png': JPEG },
    [
      { id: 'first', image: 'images/a.png', reference_output: String.raw`\frac{a}{b}` },
      // A path from the machine that made the kit: the file is looked up under images/.
      { id: 2, image_path: '/home/someone/kit/images/b.jpg', reference_output: '' },
      // No image key: the id names the file.
      { id: '0007', reference_output: 'x' },
      // The format comes from the file's first bytes, not from its name.
      { file: 'd.png', reference_output: 'y' },
    ],
  );
  const items = kit.readKit(directory);
  assert.deepEqual(
    items.map(({ id, name, format, reference }) => ({ id, name, format, reference })),
    [
      { id: 'first', name: 'images/a.png', format: 'png', reference: String.raw`\frac{a}{b}` },
      { id: '2', name: 'images/b.jpg', format: 'jpeg', reference: '' },
      { id: '0007', name: 'images/0007.png', format: 'png', reference: 'x' },
      { id: 'images/d.png', name: 'images/d.png', format: 'jpeg', reference: 'y' },
    ],
  );
  assert.deepEqual(items[0].bytes, PNG);
  assert.equal(items[1].file, path.join(directory, 'images', 'b.jpg'));
  assert.equal(kit.readKit(directory, { limit: 2 }).length, 2);
});

test('a kit that cannot be read says what is wrong with it', (t) => {
  assert.throws(() => kit.readKit('tests/fixtures/mfr'), /items\.jsonl cannot be read/);
  const images = { 'images/a.png': PNG, 'images/text.png': Buffer.from('not an image') };
  const kitWith = (...rows: unknown[]) => makeKit(t, images, rows);
  assert.throws(() => kit.readKit(kitWith('{"id": 1')), /line 1 is not JSON/);
  assert.throws(
    () => kit.readKit(kitWith({ image: 'a.png', reference_output: 'x' }, { image: 'a.png' })),
    /line 2 has no reference_output string/,
  );
  assert.throws(
    () => kit.readKit(kitWith({ picture: 'a.png', reference_output: 'x' })),
    /No image found .*item keys: picture, reference_output.*--image-key/,
  );
  assert.throws(
    () => kit.readKit(kitWith({ image: 'text.png', reference_output: 'x' })),
    /neither a PNG nor a JPEG/,
  );
  assert.throws(
    () => kit.readKit(kitWith({ image: 'a.png', reference_output: 'x' }), { imageKey: 'picture' }),
    /Item key "picture" names no file/,
  );
  assert.throws(() => kit.readKit(kitWith()), /has no items/);
  // A named key is used even where a usual key leads to another file.
  const both = kitWith({ image: 'text.png', scan: 'a.png', reference_output: 'x' });
  assert.throws(() => kit.readKit(both), /neither a PNG nor a JPEG/);
  assert.equal(kit.readKit(both, { imageKey: 'scan' })[0].name, 'images/a.png');
});

test('images are sorted into typeset, handwritten and photos', (t) => {
  assert.equal(kit.groupOf('typeset', 'png'), 'typeset');
  assert.equal(kit.groupOf('printed screenshot', 'png'), 'typeset');
  assert.equal(kit.groupOf('Handwritten', 'png'), 'handwritten');
  assert.equal(kit.groupOf('crohme2019', 'png'), 'handwritten');
  assert.equal(kit.groupOf('hw', 'png'), 'handwritten');
  assert.equal(kit.groupOf('images/hw001.png', 'png'), 'handwritten');
  assert.equal(kit.groupOf('a3hw9', 'png'), undefined, 'hw inside a word is not a label');
  assert.equal(kit.groupOf('photo', 'png'), 'photo');
  assert.equal(kit.groupOf('typeset', 'jpeg'), 'photo', 'a JPEG is a photo whatever its label');
  assert.equal(kit.groupOf('other', 'png'), undefined);
  assert.equal(kit.groupOf(undefined, 'png'), undefined);

  const images = {
    'images/typeset/a.png': PNG,
    'images/handwritten/b.png': PNG,
    'images/photo/c.jpg': JPEG,
  };
  const rows = [
    { image: 'images/typeset/a.png', split: 'test', kind: 'A', reference_output: 'a' },
    { image: 'images/handwritten/b.png', split: 'test', kind: 'B', reference_output: 'b' },
    { image: 'images/photo/c.jpg', split: 'test', kind: 'B', reference_output: 'c' },
  ];
  const groups = (items: KitItem[]) => items.map((item) => item.group);

  // A usual key whose values sort every item is found without being named.
  const labelled = kit.readKit(
    makeKit(
      t,
      images,
      rows.map((row, index) => ({ ...row, source: ['im2latex-print', 'hw', 'hw'][index] })),
    ),
  );
  assert.equal(kit.assignGroups(labelled), 'source');
  assert.deepEqual(groups(labelled), ['typeset', 'handwritten', 'photo']);

  // Otherwise the image path decides, if it sorts every item.
  const byPath = kit.readKit(makeKit(t, images, rows));
  assert.equal(kit.assignGroups(byPath), 'the image path');
  assert.deepEqual(groups(byPath), ['typeset', 'handwritten', 'photo']);

  // A key with values of its own needs the patterns that describe them.
  assert.throws(
    () => kit.assignGroups(byPath, { groupKey: 'kind' }),
    /Item key "kind" has values that are neither typeset nor handwritten: "A", "B"/,
  );
  const patterns = { ...kit.GROUP_PATTERNS, typeset: /^A$/, handwritten: /^B$/ };
  assert.equal(kit.assignGroups(byPath, { groupKey: 'kind', patterns }), 'kind');
  assert.deepEqual(groups(byPath), ['typeset', 'handwritten', 'photo']);

  // Nothing to go by: the error lists the keys that could be the one.
  const flat = { 'images/1.png': PNG, 'images/2.png': PNG };
  const unsorted = kit.readKit(
    makeKit(t, flat, [
      { image: '1.png', kind: 'A', reference_output: 'a' },
      { image: '2.png', kind: 'B', reference_output: 'b' },
    ]),
  );
  assert.throws(
    () => kit.assignGroups(unsorted),
    /Cannot tell typeset from handwritten items[\s\S]*--group-key[\s\S]*kind: "A", "B"/,
  );
});

test('percentiles interpolate between the two nearest timings, as numpy does', () => {
  assert.equal(kit.percentile([4, 1, 3, 2], 50), 2.5);
  assert.ok(Math.abs(kit.percentile([1, 2, 3, 4], 95) - 3.85) < 1e-12);
  assert.ok(Math.abs(kit.percentile([1, 2, 3, 4], 99) - 3.97) < 1e-12);
  assert.equal(kit.percentile([7], 99), 7);
  assert.equal(kit.percentile([10, 20], 0), 10);
  assert.equal(kit.percentile([10, 20], 100), 20);
  // Sorted as numbers, not as text.
  assert.equal(kit.percentile([100, 9, 20], 50), 20);
  assert.ok(Number.isNaN(kit.percentile([], 50)));
  const summary = kit.summarize(Array.from({ length: 100 }, (_, index) => 100 - index));
  const expected = { calls: 100, p50: 50.5, p95: 95.05, p99: 99.01, mean: 50.5, max: 100 };
  for (const [name, value] of Object.entries(expected)) {
    assert.ok(Math.abs(summary[name as keyof typeof summary] - value) < 1e-9, name);
  }
});

test('the report names the processor, its cores, the memory and the operating system', () => {
  const info = kit.systemInfo();
  assert.equal(typeof info.cpu, 'string');
  assert.ok(Number.isInteger(info.logicalCores) && (info.logicalCores as number) > 0);
  assert.ok((info.ramGiB as number) > 0);
  assert.match(info.os as string, /\S+ \(.*\)$/);
  const lines = kit.systemLines({ ...info, physicalCores: 8, logicalCores: 16, ramGiB: 15.53 });
  assert.match(
    lines.join('\n'),
    /CPU: .*\n.*Cores: +8 physical, 16 logical\n.*RAM: +15\.5 GiB\n.*OS: /,
  );
  assert.match(lines.join('\n'), /Node v\d+.*onnxruntime-node \d+\.\d+.*sharp \d+\.\d+/);
  assert.match(
    kit.systemLines({ ...info, physicalCores: undefined, logicalCores: 4 })[1],
    /4 logical \(physical count unknown\)/,
  );
});
