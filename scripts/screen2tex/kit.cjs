/* Shared by parity.cjs and latency.cjs: the latency kit, the built worker and the statistics. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { fork, execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

// The same pins as src/services/screen2tex-model.ts; tests/screen2tex-kit.test.ts compares them.
const REVISION = '7f2e73044ef2d8cc642a85ff9288bf97fd02454a';
const MODEL_FILES = [
  {
    name: 'encoder.int8.onnx',
    size: 27070902,
    sha256: '06e0ee87faf854ce481cca171353e48dd4f9252ead10e8bda4af4c6da57adc1a',
  },
  {
    name: 'decoder_mtp.int8.onnx',
    size: 12318954,
    sha256: 'f2e57008ba12886e351f5aedb898328be4362c647b700bc2edae508196c7dffd',
  },
  {
    name: 'student_onnx.json',
    size: 303,
    sha256: '5785dc276814ff0cc1e4e7fba6a26fa84593739db54408505457a2dc6cbfabb4',
  },
  {
    name: 'vocab.json',
    size: 28737,
    sha256: '73dc7da16695f2f4d959ef5cb7e684946af61af6f3c65613e191144775d77cbe',
  },
];

class UsageError extends Error {}

/** Read `--name value` and `--flag` options; `spec` maps each name to 'value' or 'flag'. */
function readOptions(argv, spec) {
  const values = {};
  for (let index = 0; index < argv.length; index++) {
    const name = argv[index];
    const key = name.startsWith('--') ? name.slice(2) : '';
    if (!Object.hasOwn(spec, key)) throw new UsageError(`Unknown option: ${name}`);
    if (spec[key] === 'flag') values[key] = true;
    else if (index + 1 < argv.length) values[key] = argv[++index];
    else throw new UsageError(`${name} needs a value.`);
  }
  return values;
}

function wholeNumber(value, name, minimum) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < minimum) {
    throw new UsageError(`--${name} must be a whole number, at least ${minimum}.`);
  }
  return number;
}

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** Refuse a model folder that is not the pinned revision: the reference outputs belong to it. */
function verifyModel(modelDir) {
  for (const file of MODEL_FILES) {
    let bytes;
    try {
      bytes = fs.readFileSync(path.join(modelDir, file.name));
    } catch {
      throw new Error(`${file.name} is missing from ${modelDir}.`);
    }
    if (bytes.length !== file.size || sha256(bytes) !== file.sha256) {
      throw new Error(`${file.name} in ${modelDir} is not the file of revision ${REVISION}.`);
    }
  }
}

const IMAGE_KEYS = [
  'image',
  'image_path',
  'image_file',
  'img',
  'path',
  'file',
  'filename',
  'file_name',
  'name',
];
const ID_KEYS = ['id', 'item_id', 'uid', 'key', 'name'];
const EXTENSIONS = ['', '.png', '.jpg', '.jpeg', '.PNG', '.JPG', '.JPEG'];

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function imageFormat(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpeg';
  return undefined;
}

/** The image of one item: named by `imageKey`, or by the first usual key that leads to a file. */
function imageFile(kitDir, row, imageKey) {
  const images = path.join(kitDir, 'images');
  for (const key of imageKey ? [imageKey] : [...IMAGE_KEYS, ...ID_KEYS]) {
    const value = row[key];
    if ((typeof value !== 'string' && typeof value !== 'number') || value === '') continue;
    const name = String(value);
    for (const extension of EXTENSIONS) {
      // A path may be relative to the kit or to images/, or absolute on the machine that made it.
      for (const candidate of [
        path.resolve(kitDir, name + extension),
        path.join(images, name + extension),
        path.join(images, path.basename(name.replace(/\\/g, '/')) + extension),
      ]) {
        if (isFile(candidate)) return candidate;
      }
    }
  }
  const keys = Object.keys(row).join(', ');
  throw new Error(
    imageKey
      ? `Item key "${imageKey}" names no file under ${kitDir} (item keys: ${keys}).`
      : `No image found for an item of ${kitDir} (item keys: ${keys}). Name the key with --image-key.`,
  );
}

/**
 * Read items.jsonl and every image into memory. Each item gets `id`, `file`, `name` (its path
 * inside the kit), `format` ('png' or 'jpeg', from the file's first bytes), `bytes`,
 * `reference` (its reference_output) and `row` (the parsed line).
 */
function readKit(kitDir, { imageKey, limit } = {}) {
  const itemsFile = path.join(kitDir, 'items.jsonl');
  let text;
  try {
    text = fs.readFileSync(itemsFile, 'utf8');
  } catch {
    throw new Error(`${itemsFile} cannot be read. Pass the kit folder with --kit.`);
  }
  const items = [];
  const lines = text.split(/\r?\n/);
  for (let line = 0; line < lines.length; line++) {
    if (!lines[line].trim()) continue;
    if (limit !== undefined && items.length >= limit) break;
    let row;
    try {
      row = JSON.parse(lines[line]);
    } catch {
      throw new Error(`${itemsFile} line ${line + 1} is not JSON.`);
    }
    if (!row || typeof row !== 'object' || typeof row.reference_output !== 'string') {
      throw new Error(`${itemsFile} line ${line + 1} has no reference_output string.`);
    }
    const file = imageFile(kitDir, row, imageKey);
    const bytes = fs.readFileSync(file);
    const format = imageFormat(bytes);
    if (!format) throw new Error(`${file} is neither a PNG nor a JPEG image.`);
    const name = path.relative(kitDir, file).replace(/\\/g, '/');
    const id = ID_KEYS.map((key) => row[key]).find((value) => value !== undefined && value !== '');
    items.push({
      id: String(id ?? name),
      file,
      name,
      format,
      bytes,
      reference: row.reference_output,
      row,
    });
  }
  if (items.length === 0) throw new Error(`${itemsFile} has no items.`);
  return items;
}

const GROUP_KEYS = [
  'group',
  'category',
  'kind',
  'type',
  'style',
  'subset',
  'source',
  'split',
  'domain',
  'bucket',
  'tag',
  'label',
  'dataset',
  'origin',
  'modality',
];
const GROUPS = ['typeset', 'handwritten', 'photo'];
const GROUP_PATTERNS = {
  photo: /photo|camera|phone/i,
  handwritten: /hand|(?<![a-z0-9])hw(?![a-z])|crohme|hme100k|mathwriting/i,
  typeset: /type|print|render|synth|screen|latex|pdf|arxiv/i,
};

/** A JPEG is a photo; a PNG is what its label says, tried as photo, handwritten, then typeset. */
function groupOf(label, format, patterns = GROUP_PATTERNS) {
  if (format === 'jpeg') return 'photo';
  if (typeof label !== 'string') return undefined;
  return ['photo', 'handwritten', 'typeset'].find((group) => patterns[group].test(label));
}

/**
 * Set `group` on every item from the item key `groupKey`. Without a key, use the first usual
 * key, then the image path, that sorts every item and finds both typeset and handwritten ones.
 * Returns the name of what was used.
 */
function assignGroups(items, { groupKey, patterns = GROUP_PATTERNS } = {}) {
  const labels = (key) => (item) => (key === undefined ? item.name : item.row[key]);
  const sort = (label) => items.map((item) => groupOf(label(item), item.format, patterns));
  const sources = groupKey ? [groupKey] : [...GROUP_KEYS, undefined];
  for (const key of sources) {
    const groups = sort(labels(key));
    const complete = groups.every(Boolean);
    if (groupKey && !complete) {
      const unsorted = new Set(
        items.filter((_, index) => !groups[index]).map((item) => JSON.stringify(item.row[key])),
      );
      throw new Error(
        `Item key "${key}" has values that are neither typeset nor handwritten: ` +
          `${[...unsorted].slice(0, 12).join(', ')}. Describe them with --typeset or --handwritten.`,
      );
    }
    if (complete && (groupKey || (groups.includes('typeset') && groups.includes('handwritten')))) {
      items.forEach((item, index) => (item.group = groups[index]));
      return key ?? 'the image path';
    }
  }
  const seen = [];
  for (const key of Object.keys(items[0].row)) {
    if (key === 'reference_output') continue;
    const values = new Set(items.map((item) => JSON.stringify(item.row[key])));
    if (values.size <= 12) seen.push(`  ${key}: ${[...values].join(', ')}`);
  }
  throw new Error(
    'Cannot tell typeset from handwritten items. Name the item key with --group-key, and if its ' +
      'values are unusual describe them with --typeset REGEX and --handwritten REGEX.\n' +
      `Item keys with few values:\n${seen.join('\n') || '  (none)'}`,
  );
}

/** Start the built worker with the screen2tex engine, as the app does, over Node messaging. */
function startWorker(workerFile, modelDir) {
  if (!isFile(workerFile)) {
    throw new Error(`${workerFile} does not exist. Run "npm run build" first.`);
  }
  const child = fork(workerFile, ['screen2tex'], { silent: true });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr = (stderr + chunk.toString()).slice(-4000);
  });
  child.stdout.resume();
  let ended;
  child.once('exit', (code, signal) => {
    ended = `The worker exited (${signal ?? `code ${code}`}). ${stderr}`.trim();
  });
  let lastId = 0;
  return {
    /**
     * Recognize one image. Resolves with the worker's message, `{ result }` or `{ error }`, and
     * `roundTripMs`: base64 encoding, both messages and the recognition, as the app waits for it.
     */
    recognize(image, timeoutMs = 120_000) {
      const id = ++lastId;
      return new Promise((resolve, reject) => {
        if (ended) {
          reject(new Error(ended));
          return;
        }
        const started = performance.now();
        const timer = setTimeout(() => {
          cleanup();
          child.kill();
          reject(new Error(`The worker did not answer within ${timeoutMs / 1000} seconds.`));
        }, timeoutMs);
        const cleanup = () => {
          clearTimeout(timer);
          child.removeListener('message', onMessage);
          child.removeListener('error', onError);
          child.removeListener('exit', onExit);
        };
        const onMessage = (message) => {
          if (message.id !== id) return;
          const roundTripMs = performance.now() - started;
          cleanup();
          resolve({ ...message, roundTripMs });
        };
        const onError = (error) => {
          cleanup();
          reject(error);
        };
        const onExit = (code, signal) => {
          cleanup();
          reject(new Error(`The worker exited (${signal ?? `code ${code}`}). ${stderr}`.trim()));
        };
        child.on('message', onMessage);
        child.once('error', onError);
        child.once('exit', onExit);
        // allowIncomplete: an output cut off by the loop guard or the token limit comes back
        // as a string, as from the Python runtime, where the app would show an error.
        child.send({
          id,
          modelDir,
          imageBase64: image.toString('base64'),
          allowIncomplete: true,
        });
      });
    },
    close() {
      if (child.connected) child.disconnect();
    },
  };
}

/** A percentile with linear interpolation between the two nearest values, as numpy does. */
function percentile(values, percent) {
  if (values.length === 0) return NaN;
  const sorted = Float64Array.from(values).sort();
  const rank = ((sorted.length - 1) * percent) / 100;
  const below = Math.floor(rank);
  const above = Math.ceil(rank);
  return sorted[below] + (sorted[above] - sorted[below]) * (rank - below);
}

function summarize(values) {
  return {
    calls: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    max: Math.max(...values),
  };
}

function command(file, args) {
  return execFileSync(file, args, {
    encoding: 'utf8',
    timeout: 15_000,
    stdio: ['ignore', 'pipe', 'ignore'],
    windowsHide: true,
  }).trim();
}

/** Physical cores, which os.cpus() does not tell apart from hardware threads. */
function physicalCores() {
  try {
    if (process.platform === 'linux') {
      const cores = new Set();
      for (const block of fs.readFileSync('/proc/cpuinfo', 'utf8').split(/\n\s*\n/)) {
        const socket = /^physical id\s*:\s*(\d+)/m.exec(block);
        const core = /^core id\s*:\s*(\d+)/m.exec(block);
        if (socket && core) cores.add(`${socket[1]}:${core[1]}`);
      }
      if (cores.size > 0) return cores.size;
      const listed = command('lscpu', ['-p=CORE,SOCKET'])
        .split('\n')
        .filter((line) => line && !line.startsWith('#'));
      return new Set(listed).size || undefined;
    }
    if (process.platform === 'darwin') return Number(command('sysctl', ['-n', 'hw.physicalcpu']));
    if (process.platform === 'win32') {
      return Number(
        command('powershell.exe', [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '(Get-CimInstance Win32_Processor | Measure-Object NumberOfCores -Sum).Sum',
        ]),
      );
    }
  } catch {
    // Reported as unknown.
  }
  return undefined;
}

function operatingSystem() {
  let name = '';
  try {
    if (process.platform === 'linux') {
      const pretty = /^PRETTY_NAME="?([^"\n]*)"?$/m.exec(
        fs.readFileSync('/etc/os-release', 'utf8'),
      );
      name = pretty ? pretty[1] : '';
    } else if (process.platform === 'darwin') {
      name = `macOS ${command('sw_vers', ['-productVersion'])}`;
    } else {
      name = os.version();
    }
  } catch {
    // Fall back to the kernel name below.
  }
  const kernel = `${os.type()} ${os.release()}`;
  return name ? `${name} (${kernel}, ${process.arch})` : `${kernel} (${process.arch})`;
}

/** The machine and the libraries the numbers belong to. */
function systemInfo() {
  const cpus = os.cpus();
  const info = {
    cpu: cpus[0] ? cpus[0].model.replace(/\s+/g, ' ').trim() : 'unknown',
    physicalCores: physicalCores(),
    logicalCores: cpus.length,
    ramGiB: os.totalmem() / 2 ** 30,
    os: operatingSystem(),
    node: process.version,
  };
  try {
    info.onnxruntime = require('onnxruntime-node/package.json').version;
  } catch {
    info.onnxruntime = 'unknown';
  }
  try {
    const { versions } = require('sharp');
    info.sharp = versions.sharp;
    info.vips = versions.vips;
  } catch {
    info.sharp = 'unknown';
  }
  return info;
}

function systemLines(info) {
  const cores = Number.isFinite(info.physicalCores)
    ? `${info.physicalCores} physical, ${info.logicalCores} logical`
    : `${info.logicalCores} logical (physical count unknown)`;
  return [
    `  CPU:      ${info.cpu}`,
    `  Cores:    ${cores}`,
    `  RAM:      ${info.ramGiB.toFixed(1)} GiB`,
    `  OS:       ${info.os}`,
    `  Runtime:  Node ${info.node}, onnxruntime-node ${info.onnxruntime}, ` +
      `sharp ${info.sharp}${info.vips ? ` (libvips ${info.vips})` : ''}`,
  ];
}

/** Run a script's main function; a usage error prints the usage text. */
function run(main, usage) {
  main().catch((error) => {
    if (error instanceof UsageError) process.stderr.write(`${error.message}\n\n${usage}\n`);
    else process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
    process.exitCode = 2;
  });
}

module.exports = {
  GROUPS,
  GROUP_PATTERNS,
  MODEL_FILES,
  REVISION,
  UsageError,
  assignGroups,
  groupOf,
  imageFormat,
  percentile,
  readKit,
  readOptions,
  run,
  sha256,
  startWorker,
  summarize,
  systemInfo,
  systemLines,
  verifyModel,
  wholeNumber,
};
