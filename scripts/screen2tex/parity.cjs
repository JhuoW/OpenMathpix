#!/usr/bin/env node
/* Compare the built worker's screen2tex output with the Python runtime's, image by image. */
const fs = require('node:fs');
const path = require('node:path');
const kit = require('./kit.cjs');

const USAGE = `Usage: node scripts/screen2tex/parity.cjs --kit DIRECTORY --model-dir DIRECTORY [options]

  --kit DIRECTORY        latency_kit_v2: images/ and items.jsonl with reference_output
  --model-dir DIRECTORY  the four files of the pinned screen2tex revision
  --worker FILE          the built worker (default: out/main/mfr-worker.js)
  --reference FILE       compare with the outputs of another run of the Python runtime instead
                         of reference_output: a report of the kit's run_latency.py
  --before-repair        compare the LaTeX before the KaTeX repair, for a reference made
                         without it (run_latency.py --no-repair)
  --limit N              compare the first N items only
  --output FILE          also write the comparison as JSON

Each image goes through the worker as it does in the app. The final LaTeX, after the KaTeX
check and repair, is compared with the reference, character for character, as the kit's
runtime returns it. A report that records its repair setting decides which of the two strings
is compared. Exits with 0 when all match.`;

const KINDS = [
  { format: 'png', title: 'PNG screenshots' },
  { format: 'jpeg', title: 'JPEG photos' },
];

function firstDifference(a, b) {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index++;
  return index;
}

async function main() {
  const options = kit.readOptions(process.argv.slice(2), {
    kit: 'value',
    'model-dir': 'value',
    worker: 'value',
    reference: 'value',
    'before-repair': 'flag',
    limit: 'value',
    output: 'value',
  });
  if (!options.kit || !options['model-dir'])
    throw new kit.UsageError('--kit and --model-dir are required.');
  const kitDir = path.resolve(options.kit);
  const modelDir = path.resolve(options['model-dir']);
  const workerFile = path.resolve(options.worker ?? 'out/main/mfr-worker.js');
  const limit =
    options.limit === undefined ? undefined : kit.wholeNumber(options.limit, 'limit', 1);

  kit.verifyModel(modelDir);
  const items = kit.readKit(kitDir, { limit });
  let reference = 'reference_output of items.jsonl';
  // The kit's runtime repairs an output that KaTeX rejects, and reference_output is that final
  // string. A run with the repair off returns the string before it.
  let beforeRepair = options['before-repair'] === true;
  if (options.reference) {
    const file = path.resolve(options.reference);
    const { outputs, repair } = kit.readReference(file);
    for (const item of items) {
      if (!outputs.has(item.id)) throw new Error(`${file} has no output for item ${item.id}.`);
      item.reference = outputs.get(item.id);
    }
    reference = `the outputs in ${file}`;
    if (repair !== undefined) beforeRepair = !repair;
  }
  const compared = beforeRepair
    ? 'the LaTeX before the KaTeX repair'
    : 'the final LaTeX, after the KaTeX repair';
  const system = kit.systemInfo();
  const count = (format) => items.filter((item) => item.format === format).length;
  process.stdout.write(
    [
      'screen2tex parity: the built worker against the Python runtime',
      `  Kit:        ${kitDir} (${items.length} images: ${count('png')} PNG, ${count('jpeg')} JPEG)`,
      `  Reference:  ${reference}`,
      `  Compared:   ${compared}`,
      `  Model:     ${modelDir} (revision ${kit.REVISION}, four files verified)`,
      `  Worker:     ${workerFile} (SHA-256 ${kit.sha256(fs.readFileSync(workerFile)).slice(0, 16)}…)`,
      ...kit.systemLines(system),
      '',
      '',
    ].join('\n'),
  );

  const worker = kit.startWorker(workerFile, modelDir);
  const rows = [];
  try {
    for (const [index, item] of items.entries()) {
      const message = await worker.recognize(item.bytes);
      const row = {
        index: index + 1,
        id: item.id,
        image: item.name,
        format: item.format,
        group: item.group,
        bucket: item.bucket,
        reference: item.reference,
      };
      if (message.error) {
        row.match = false;
        row.error = message.error;
      } else {
        const { result } = message;
        row.output = beforeRepair ? result.unrepairedLatex : result.latex;
        row.match = row.output === item.reference;
        row.tokens = result.tokenCount;
        row.stop = result.stopReason;
        row.repairs = result.repairs;
        // The other of the two strings, where the repair changed the output.
        if (result.repairs.length > 0) {
          if (beforeRepair) row.repaired = result.latex;
          else row.unrepaired = result.unrepairedLatex;
        }
      }
      rows.push(row);
      if (process.stdout.isTTY) {
        const wrong = rows.filter((entry) => !entry.match).length;
        process.stdout.write(`\r  ${rows.length} of ${items.length} compared, ${wrong} different`);
      }
    }
  } finally {
    worker.close();
  }
  if (process.stdout.isTTY) process.stdout.write('\r\x1b[K');

  const lines = [];
  const width = Math.max(...KINDS.map((kind) => kind.title.length), 'Total'.length) + 1;
  const tally = (title, list) =>
    `${`${title}:`.padEnd(width + 1)}${list.filter((row) => row.match).length} of ${list.length} match`;
  const byKind = KINDS.map((kind) => ({
    ...kind,
    rows: rows.filter((row) => row.format === kind.format),
  }));
  for (const kind of byKind) lines.push(tally(kind.title, kind.rows));
  lines.push(tally('Total', rows));

  for (const kind of byKind) {
    const different = kind.rows.filter((row) => !row.match);
    lines.push('', `Mismatches among the ${kind.title}: ${different.length || 'none'}`);
    for (const row of different) {
      lines.push(
        '',
        `  #${row.index}  ${row.id}  ${row.image}  (${row.group}, ${row.bucket} tokens)`,
      );
      lines.push(`    reference: ${JSON.stringify(row.reference)}`);
      if (row.error) {
        lines.push(`    worker:    no output; error: ${row.error}`);
        continue;
      }
      lines.push(`    worker:    ${JSON.stringify(row.output)}`);
      const at = firstDifference(row.reference, row.output);
      lines.push(
        `    first difference at character ${at + 1}; lengths ${row.reference.length} and ` +
          `${row.output.length}; ${row.tokens} tokens, stopped by ${row.stop}`,
      );
    }
  }

  const repaired = rows.filter((row) => row.repairs?.length);
  const cut = rows.filter((row) => row.stop && row.stop !== 'eos');
  lines.push(
    '',
    'Among all outputs:',
    `  outputs changed by the KaTeX repair: ${repaired.length} of ${rows.length}`,
    `  outputs cut by the loop guard or the token limit: ${cut.length} of ${rows.length}`,
  );
  process.stdout.write(`${lines.join('\n')}\n`);

  if (options.output) {
    const output = path.resolve(options.output);
    fs.mkdirSync(path.dirname(output), { recursive: true });
    const report = {
      kit: kitDir,
      reference,
      compared,
      revision: kit.REVISION,
      system,
      total: rows.length,
      matching: rows.filter((row) => row.match).length,
      kinds: byKind.map((kind) => ({
        title: kind.title,
        total: kind.rows.length,
        matching: kind.rows.filter((row) => row.match).length,
      })),
      items: rows,
    };
    fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
    process.stdout.write(`\nWritten to ${output}\n`);
  }
  process.exitCode = rows.every((row) => row.match) ? 0 : 1;
}

kit.run(main, USAGE);
