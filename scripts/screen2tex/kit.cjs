/* Shared by parity.cjs and latency.cjs: the latency kit, the built worker and the statistics. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { fork, execFileSync } = require('node:child_process');
const { performance } = require('node:perf_hooks');

// The same pins as src/services/screen2tex-model.ts; tests/screen2tex-kit.test.ts compares them.
const REVISION = '3319cbf24023f005d076999c6cc39e9e6ab71a3a';
const MODEL_FILES = [
  {
    name: 'encoder.int8.onnx',
    size: 117564211,
    sha256: '171d2c05206d54c70c47294932f1c15b8adfaa053d176f4f2701a43e1805dfe2',
  },
  {
    name: 'decoder_mtp.int8.onnx',
    size: 53182770,
    sha256: 'fc5e230ece387f1dda77318e16976d162addfdedb7c985b67a4dbe07b23e501b',
  },
  {
    name: 'student_onnx.json',
    size: 304,
    sha256: '138d67e557027c51d80541426202a3dae586f767a05ccbbff09186286c8c78dc',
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

function imageFormat(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpeg';
  return undefined;
}

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

// The three kinds of images the kit's report tells apart (its `group/domain`): screenshots of
// typeset and of handwritten formulas, and phone photos of handwritten ones.
const GROUPS = ['typeset', 'handwritten', 'photos'];
const BUCKETS = ['<=20', '21-60', '61-150', '>150'];

/**
 * Read items.jsonl of latency_kit_v2 and every image into memory. A line has `id`, `file` (the
 * image's path inside the kit), `group` ("screens" or "photos"), `domain` ("typeset" or
 * "handwritten"), `bucket` (the formula's length class) and `reference_output` (the Python
 * runtime's final string, after the KaTeX repair). Each item gets
 * `id`, `name` (that path), `format` ('png' or 'jpeg', from the file's first bytes), `bytes`,
 * `reference`, `group` (one of GROUPS), `domain` and `bucket`.
 */
function readKit(kitDir, { limit } = {}) {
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
    const where = `${itemsFile} line ${line + 1}`;
    let row;
    try {
      row = JSON.parse(lines[line]);
    } catch {
      throw new Error(`${where} is not JSON.`);
    }
    if (!row || typeof row !== 'object') throw new Error(`${where} is not an item.`);
    for (const key of ['id', 'file', 'reference_output']) {
      if (typeof row[key] !== 'string') throw new Error(`${where} has no ${key} string.`);
    }
    if (!['screens', 'photos'].includes(row.group)) {
      throw new Error(
        `${where}: group is ${JSON.stringify(row.group)}, not "screens" or "photos".`,
      );
    }
    if (!['typeset', 'handwritten'].includes(row.domain)) {
      throw new Error(
        `${where}: domain is ${JSON.stringify(row.domain)}, not "typeset" or "handwritten".`,
      );
    }
    const file = path.resolve(kitDir, row.file);
    const inside = path.relative(kitDir, file);
    if (!inside || inside.startsWith('..') || path.isAbsolute(inside) || !isFile(file)) {
      throw new Error(`${where}: ${JSON.stringify(row.file)} is not a file of the kit.`);
    }
    const bytes = fs.readFileSync(file);
    const format = imageFormat(bytes);
    if (!format) throw new Error(`${file} is neither a PNG nor a JPEG image.`);
    items.push({
      id: row.id,
      name: inside.replace(/\\/g, '/'),
      format,
      bytes,
      reference: row.reference_output,
      group: row.group === 'photos' ? 'photos' : row.domain,
      domain: row.domain,
      bucket: typeof row.bucket === 'string' ? row.bucket : undefined,
    });
  }
  if (items.length === 0) throw new Error(`${itemsFile} has no items.`);
  return items;
}

/**
 * Another run of the Python runtime: a report written by the kit's run_latency.py (its
 * `outputs`), or a JSON object of id and string. `outputs` has the strings by item id. `repair`
 * tells whether that run applied the KaTeX repair to them, as a report records it in
 * `settings.repair`; it is undefined when the file does not say.
 */
function readReference(file) {
  let report;
  try {
    report = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new Error(`${file} cannot be read as JSON.`);
  }
  const isReport = Boolean(report) && typeof report.outputs === 'object';
  const outputs = isReport ? report.outputs : report;
  if (
    !outputs ||
    typeof outputs !== 'object' ||
    Array.isArray(outputs) ||
    !Object.values(outputs).every((value) => typeof value === 'string')
  ) {
    throw new Error(`${file} has no outputs: an object of item id and LaTeX string.`);
  }
  const repair = isReport ? report.settings?.repair : undefined;
  return {
    outputs: new Map(Object.entries(outputs)),
    repair: typeof repair === 'boolean' ? repair : undefined,
  };
}

/** The outputs of another run of the Python runtime, by item id (see readReference). */
function readOutputs(file) {
  return readReference(file).outputs;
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
  BUCKETS,
  GROUPS,
  MODEL_FILES,
  REVISION,
  UsageError,
  imageFormat,
  percentile,
  readKit,
  readOptions,
  readReference,
  readOutputs,
  run,
  sha256,
  startWorker,
  summarize,
  systemInfo,
  systemLines,
  verifyModel,
  wholeNumber,
};
