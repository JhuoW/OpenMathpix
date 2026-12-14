#!/usr/bin/env node
/* Time the built worker's screen2tex engine on the latency kit, with the kit's protocol. */
const fs = require('node:fs');
const path = require('node:path');
const kit = require('./kit.cjs');

const USAGE = `Usage: node scripts/screen2tex/latency.cjs --kit DIRECTORY --model-dir DIRECTORY [options]

  --kit DIRECTORY        latency_kit_v2: images/ and items.jsonl
  --model-dir DIRECTORY  the four files of the pinned screen2tex revision
  --worker FILE          the built worker (default: out/main/mfr-worker.js)
  --warmup N             warm-up calls before timing (default: 20)
  --passes N             timed passes over all images (default: 3)
  --limit N              use the first N items only
  --output FILE          also write every timing as JSON

The protocol of the kit's run_latency.py: load the model, make one first call and the warm-up
calls, then time every image in each pass, from the image bytes in memory to the final LaTeX
string.`;

// The kit's success criterion: p95 over all calls and in each domain.
const TARGET_P95_MS = 1500;

function table(title, rows) {
  const number = (value) => value.toFixed(1).padStart(9);
  const lines = [
    `${title.padEnd(14)}${'images'.padStart(7)}${'calls'.padStart(7)}` +
      ['p50', 'p95', 'p99', 'mean', 'max'].map((name) => name.padStart(9)).join(''),
  ];
  for (const row of rows) {
    lines.push(
      `${row.name.padEnd(14)}${String(row.images).padStart(7)}${String(row.calls).padStart(7)}` +
        [row.p50, row.p95, row.p99, row.mean, row.max].map(number).join(''),
    );
  }
  return lines;
}

async function main() {
  const options = kit.readOptions(process.argv.slice(2), {
    kit: 'value',
    'model-dir': 'value',
    worker: 'value',
    warmup: 'value',
    passes: 'value',
    limit: 'value',
    output: 'value',
  });
  if (!options.kit || !options['model-dir'])
    throw new kit.UsageError('--kit and --model-dir are required.');
  const kitDir = path.resolve(options.kit);
  const modelDir = path.resolve(options['model-dir']);
  const workerFile = path.resolve(options.worker ?? 'out/main/mfr-worker.js');
  const warmup = kit.wholeNumber(options.warmup ?? 20, 'warmup', 0);
  const passes = kit.wholeNumber(options.passes ?? 3, 'passes', 1);
  const limit =
    options.limit === undefined ? undefined : kit.wholeNumber(options.limit, 'limit', 1);

  kit.verifyModel(modelDir);
  // Every image is in memory before the model loads; no call below reads a file.
  const items = kit.readKit(kitDir, { limit });
  const system = kit.systemInfo();
  const members = (group) => items.filter((item) => item.group === group);
  process.stdout.write(
    [
      'screen2tex latency: the built worker on the CPU, 4 intra-op threads',
      ...kit.systemLines(system),
      `  Kit:      ${kitDir}`,
      `            ${items.length} images: ` +
        kit.GROUPS.map((group) => `${members(group).length} ${group}`).join(', '),
      `  Model:    ${modelDir} (revision ${kit.REVISION}, four files verified)`,
      `  Worker:   ${workerFile}`,
      '',
      '',
    ].join('\n'),
  );

  const worker = kit.startWorker(workerFile, modelDir);
  const progress = (text) => {
    if (process.stdout.isTTY) process.stdout.write(`\r\x1b[K  ${text}`);
  };
  const failures = [];
  let loadMs;
  let firstCallMs;
  let peakRssKiB = 0;
  try {
    // The first call loads the model; the worker reports how long that took.
    progress('loading the model, first call');
    const first = await worker.recognize(items[0].bytes);
    if (first.error) throw new Error(`The first call failed: ${first.error}`);
    loadMs = first.result.loadMs;
    firstCallMs = first.result.elapsedMs;
    for (let call = 0; call < warmup; call++) {
      progress(`warm-up call ${call + 1} of ${warmup}`);
      await worker.recognize(items[call % items.length].bytes);
    }
    for (const item of items) {
      item.engineMs = [];
      item.roundTripMs = [];
    }
    for (let pass = 1; pass <= passes; pass++) {
      for (const [index, item] of items.entries()) {
        if (index % 10 === 0)
          progress(`pass ${pass} of ${passes}, image ${index + 1} of ${items.length}`);
        const message = await worker.recognize(item.bytes);
        if (message.error) {
          failures.push({ pass, id: item.id, image: item.name, error: message.error });
          continue;
        }
        // elapsedMs is measured inside the engine: it starts with the image bytes and ends with
        // the final LaTeX string, after the KaTeX check and repair.
        item.engineMs.push(message.result.elapsedMs);
        item.roundTripMs.push(message.roundTripMs);
        // The kit's reference_output is the final string as well, after the repair.
        item.output = message.result.latex;
        item.tokens = message.result.tokenCount;
        item.stop = message.result.stopReason;
        peakRssKiB = Math.max(peakRssKiB, message.result.peakRssKiB ?? 0);
      }
    }
  } finally {
    worker.close();
  }
  progress('');
  if (process.stdout.isTTY) process.stdout.write('\r');

  const summary = (name, list, field) => {
    const values = list.flatMap((item) => item[field]);
    return values.length > 0 ? [{ name, images: list.length, ...kit.summarize(values) }] : [];
  };
  const statistics = (field) => [
    ...kit.GROUPS.flatMap((group) => summary(group, members(group), field)),
    ...summary('all', items, field),
  ];
  const engine = statistics('engineMs');
  const roundTrip = statistics('roundTripMs');
  // As the kit counts them: the photos are handwritten too.
  const domains = ['typeset', 'handwritten'].flatMap((domain) =>
    summary(
      domain,
      items.filter((item) => item.domain === domain),
      'engineMs',
    ),
  );
  const buckets = kit.BUCKETS.flatMap((bucket) =>
    summary(
      bucket,
      items.filter((item) => item.bucket === bucket),
      'engineMs',
    ),
  );
  const worst = Math.max(
    ...[...domains, ...summary('all', items, 'engineMs')].map((row) => row.p95),
  );
  const timed = items.reduce((sum, item) => sum + item.engineMs.length, 0);
  const cut = items.filter((item) => item.stop && item.stop !== 'eos');
  const same = items.filter((item) => item.output === item.reference);
  const lines = [
    'Protocol',
    `  model load ${loadMs.toFixed(0)} ms, first call ${firstCallMs.toFixed(0)} ms, ` +
      `${warmup} warm-up calls, then ${passes} passes over ${items.length} images: ` +
      `${timed} timed calls, one at a time`,
    '  percentiles are over all timed calls of a group, with linear interpolation',
    '',
    ...table('Latency, ms', engine),
    '  from the image bytes in memory to the final LaTeX string: image decoding, preprocessing,',
    '  encoder, decoding, detokenization, KaTeX check and repair',
    '',
    ...table('In the app, ms', roundTrip),
    '  the same calls as the app waits for them: plus base64 and the messages to and from the',
    '  worker process',
    '',
    `The kit's target, a p95 of at most ${TARGET_P95_MS} ms over all calls and in each domain: ` +
      `${worst <= TARGET_P95_MS ? 'met' : 'not met'} (worst p95 ${worst.toFixed(1)} ms)`,
    `Peak memory of the worker process: ${(peakRssKiB / 1024).toFixed(0)} MiB`,
    `Outputs cut by the loop guard or the token limit: ${cut.length} of ${items.length}`,
    `Outputs equal to the kit's reference_output: ${same.length} of ${items.length}` +
      (same.length < items.length ? ' (parity.cjs lists the others)' : ''),
  ];
  if (failures.length > 0) {
    lines.push('', `Calls that failed and are not in the numbers: ${failures.length}`);
    for (const failure of failures.slice(0, 20)) {
      lines.push(`  pass ${failure.pass}  ${failure.id}  ${failure.image}: ${failure.error}`);
    }
    if (failures.length > 20) lines.push(`  and ${failures.length - 20} more`);
  }
  process.stdout.write(`${lines.join('\n')}\n`);

  if (options.output) {
    const output = path.resolve(options.output);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const report = {
      kit: kitDir,
      revision: kit.REVISION,
      system,
      intraOpThreads: 4,
      loadMs,
      firstCallMs,
      warmupCalls: warmup,
      passes,
      latencyMs: engine,
      latencyByDomainMs: domains,
      latencyByBucketMs: buckets,
      roundTripMs: roundTrip,
      targetP95Ms: TARGET_P95_MS,
      targetMet: worst <= TARGET_P95_MS,
      peakRssKiB,
      sameAsReference: same.length,
      failures,
      items: items.map((item) => ({
        id: item.id,
        image: item.name,
        group: item.group,
        bucket: item.bucket,
        tokens: item.tokens,
        stop: item.stop,
        sameAsReference: item.output === item.reference,
        engineMs: item.engineMs,
        roundTripMs: item.roundTripMs,
      })),
    };
    fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(`\nWritten to ${output}\n`);
  }
  process.exitCode = failures.length > 0 ? 1 : 0;
}

kit.run(main, USAGE);
