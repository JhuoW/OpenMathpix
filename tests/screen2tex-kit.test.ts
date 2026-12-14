import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { SCREEN2TEX_FILES, SCREEN2TEX_REVISION } from '../src/services/screen2tex-model';

// The helpers behind scripts/screen2tex/parity.cjs and latency.cjs.
interface KitItem {
  id: string;
  name: string;
  format: 'png' | 'jpeg';
  bytes: Buffer;
  reference: string;
  group: 'typeset' | 'handwritten' | 'photos';
  domain: 'typeset' | 'handwritten';
  bucket?: string;
}
const loadScript = createRequire(path.resolve('package.json'));
const kit = loadScript('./scripts/screen2tex/kit.cjs') as {
  REVISION: string;
  MODEL_FILES: { name: string; size: number; sha256: string }[];
  GROUPS: string[];
  BUCKETS: string[];
  readOptions(argv: string[], spec: Record<string, 'value' | 'flag'>): Record<string, unknown>;
  wholeNumber(value: unknown, name: string, minimum: number): number;
  verifyModel(modelDir: string): void;
  readKit(kitDir: string, options?: { limit?: number }): KitItem[];
  readReference(file: string): { outputs: Map<string, string>; repair?: boolean };
  readOutputs(file: string): Map<string, string>;
  percentile(values: number[], percent: number): number;
  summarize(values: number[]): Record<'calls' | 'p50' | 'p95' | 'p99' | 'mean' | 'max', number>;
  systemInfo(): Record<string, unknown>;
  systemLines(info: Record<string, unknown>): string[];
};

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const JPEG = Buffer.from('ffd8ffe000104a46494600010100', 'hex');

function temporary(t: TestContext, prefix: string): string {
  const directory = mkdtempSync(path.join(tmpdir(), prefix));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

/** A kit folder with the given images and items.jsonl lines, removed after the test. */
function makeKit(t: TestContext, images: Record<string, Buffer>, rows: unknown[]): string {
  const directory = temporary(t, 'openmathpix-kit-');
  for (const [name, bytes] of Object.entries(images)) {
    const file = path.join(directory, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
  const lines = rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row)));
  writeFileSync(path.join(directory, 'items.jsonl'), `${lines.join('\n')}\n\n`);
  return directory;
}

/** A line of latency_kit_v2's items.jsonl. */
const row = (id: string, file: string, group: string, domain: string, reference: string) => ({
  id,
  group,
  set: 'a_set',
  domain,
  bucket: '<=20',
  gt_tokens: 7,
  file,
  reference_output: reference,
});

test('the benchmark scripts check the same model files as the app downloads', () => {
  assert.equal(kit.REVISION, SCREEN2TEX_REVISION);
  assert.deepEqual(
    kit.MODEL_FILES,
    SCREEN2TEX_FILES.map(({ name, size, sha256 }) => ({ name, size, sha256 })),
  );
  assert.throws(() => kit.verifyModel('tests/fixtures/mfr'), /encoder\.int8\.onnx is missing/);
});

test('a model folder with a changed file is refused before anything is compared', (t) => {
  const directory = temporary(t, 'openmathpix-kit-model-');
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

test('kit items keep their reference output, their image in memory and their kind', (t) => {
  const directory = makeKit(
    t,
    { 'images/a.png': PNG, 'images/b.png': PNG, 'images/c.jpg': JPEG, 'images/d.png': JPEG },
    [
      row('first', 'images/a.png', 'screens', 'typeset', String.raw`\frac{a}{b}`),
      row('second', 'images/b.png', 'screens', 'handwritten', ''),
      // The kit's photos are of handwritten formulas; they are a kind of their own.
      row('third', 'images/c.jpg', 'photos', 'handwritten', 'x'),
      // The format comes from the file's first bytes, not from its name.
      { ...row('fourth', 'images/d.png', 'screens', 'typeset', 'y'), bucket: '>150' },
    ],
  );
  const items = kit.readKit(directory);
  assert.deepEqual(
    items.map((item) => [
      item.id,
      item.name,
      item.format,
      item.reference,
      item.group,
      item.domain,
      item.bucket,
    ]),
    [
      ['first', 'images/a.png', 'png', String.raw`\frac{a}{b}`, 'typeset', 'typeset', '<=20'],
      ['second', 'images/b.png', 'png', '', 'handwritten', 'handwritten', '<=20'],
      ['third', 'images/c.jpg', 'jpeg', 'x', 'photos', 'handwritten', '<=20'],
      ['fourth', 'images/d.png', 'jpeg', 'y', 'typeset', 'typeset', '>150'],
    ],
  );
  assert.deepEqual(items[0].bytes, PNG);
  assert.equal(kit.readKit(directory, { limit: 2 }).length, 2);
  assert.deepEqual(kit.GROUPS, ['typeset', 'handwritten', 'photos']);
  assert.deepEqual(kit.BUCKETS, ['<=20', '21-60', '61-150', '>150']);
});

test('a kit that cannot be read says what is wrong with it', (t) => {
  assert.throws(() => kit.readKit('tests/fixtures/mfr'), /items\.jsonl cannot be read/);
  const images = { 'images/a.png': PNG, 'images/text.png': Buffer.from('not an image') };
  const kitWith = (...rows: unknown[]) => makeKit(t, images, rows);
  const good = row('1', 'images/a.png', 'screens', 'typeset', 'x');
  assert.throws(() => kit.readKit(kitWith('{"id": 1')), /line 1 is not JSON/);
  assert.throws(() => kit.readKit(kitWith(good, 'null')), /line 2 is not an item/);
  assert.throws(
    () => kit.readKit(kitWith(good, { ...good, reference_output: undefined })),
    /line 2 has no reference_output string/,
  );
  assert.throws(() => kit.readKit(kitWith({ ...good, id: 7 })), /line 1 has no id string/);
  assert.throws(() => kit.readKit(kitWith({ ...good, file: undefined })), /has no file string/);
  assert.throws(
    () => kit.readKit(kitWith({ ...good, group: 'scans' })),
    /group is "scans", not "screens" or "photos"/,
  );
  assert.throws(
    () => kit.readKit(kitWith({ ...good, domain: 'printed' })),
    /domain is "printed", not "typeset" or "handwritten"/,
  );
  assert.throws(
    () => kit.readKit(kitWith({ ...good, file: 'images/missing.png' })),
    /"images\/missing\.png" is not a file of the kit/,
  );
  // A path that leaves the kit is not followed.
  assert.throws(
    () => kit.readKit(kitWith({ ...good, file: '../items.jsonl' })),
    /is not a file of the kit/,
  );
  assert.throws(
    () => kit.readKit(kitWith({ ...good, file: 'images/text.png' })),
    /neither a PNG nor a JPEG/,
  );
  assert.throws(() => kit.readKit(kitWith()), /has no items/);
});

test('the outputs of another run are read from a report of the kit or a plain object', (t) => {
  const directory = temporary(t, 'openmathpix-kit-outputs-');
  const write = (name: string, value: unknown) => {
    const file = path.join(directory, name);
    writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value));
    return file;
  };
  // run_latency.py writes its outputs next to the timings.
  const report = write('report.json', { kit: 'latency_kit_v2', outputs: { a: 'x=1', b: '' } });
  assert.deepEqual(
    [...kit.readOutputs(report)],
    [
      ['a', 'x=1'],
      ['b', ''],
    ],
  );
  assert.deepEqual(
    [...kit.readOutputs(write('plain.json', { a: String.raw`\frac{1}{2}` }))],
    [['a', String.raw`\frac{1}{2}`]],
  );
  // A report records whether its outputs went through the KaTeX repair; parity.cjs compares
  // the worker's string of the same stage. A plain object, or a report without it, does not say.
  for (const repair of [true, false]) {
    const file = write(`repair-${repair}.json`, { settings: { repair }, outputs: { a: 'x' } });
    assert.equal(kit.readReference(file).repair, repair);
    assert.deepEqual([...kit.readReference(file).outputs], [['a', 'x']]);
  }
  assert.equal(kit.readReference(report).repair, undefined);
  assert.equal(kit.readReference(write('plain-repair.json', { a: 'x' })).repair, undefined);
  assert.equal(
    kit.readReference(write('odd.json', { settings: { repair: 'yes' }, outputs: {} })).repair,
    undefined,
  );
  assert.throws(() => kit.readOutputs(write('broken.json', '{')), /cannot be read as JSON/);
  assert.throws(() => kit.readOutputs(path.join(directory, 'none.json')), /cannot be read as JSON/);
  for (const value of [[], null, { outputs: { a: 1 } }, { a: 'x', b: 2 }, { outputs: ['x'] }]) {
    assert.throws(() => kit.readOutputs(write('bad.json', value)), /has no outputs/);
  }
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
