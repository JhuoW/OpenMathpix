import * as ort from 'onnxruntime-node';
import { SCREEN2TEX_GUARD_MIN_SPAN, type Screen2texGuardTrip } from './screen2tex-guard';
import { SCREEN2TEX_BOS, SCREEN2TEX_EOS } from './screen2tex-tokenizer';

// Multi-token greedy decoding of the screen2tex student: a port of OnnxStudent.ids_mtp in
// s2t/runtime/student_onnx.py. The decoder has extra heads that propose the tokens after the
// next one. Each run feeds the last token with those proposals; the proposals that equal the
// main head's choices are accepted, so the output is that of decoding one token at a time, in
// fewer runs.

// The guard looks once the output could hold a loop (half its minimum span, since student and
// metric tokens differ in count), then every 32 tokens.
const GUARD_FIRST_CHECK = SCREEN2TEX_GUARD_MIN_SPAN / 2;
const GUARD_EVERY = 32;

export interface Screen2texDecoderSession {
  run(feeds: Record<string, ort.Tensor>): Promise<Record<string, ort.Tensor>>;
}

export interface Screen2texDecoderShape {
  layers: number;
  heads: number;
  headSize: number;
  vocabularySize: number;
  /** Positions the decoder has, counting `<bos>`. */
  maxLength: number;
  /** Extra tokens the multi-token heads propose at each position. */
  proposals: number;
}

export interface Screen2texDecodeOptions {
  /** At most `maxLength - 1`. */
  maxTokens: number;
  /** The loop guard, given the output so far; a trip ends decoding. */
  guard?: (tokens: readonly number[]) => Screen2texGuardTrip | undefined;
  /** Called before each decoder run; throws to abandon the recognition. */
  checkTimeout?: () => void;
}

export interface Screen2texDecoded {
  tokens: number[];
  /** True when the output ended with `<eos>`. */
  finished: boolean;
  /** The guard's trip when it ended decoding; its text replaces the decoded tokens. */
  guard?: Screen2texGuardTrip;
  /** Log probability of each output token, and of `<eos>` last when the output ended with it. */
  logProbabilities: number[];
  decoderRuns: number;
}

const MODEL_ERROR = 'screen2tex 模型文件不兼容或已损坏，请重新下载模型。';

function sameDims(tensor: ort.Tensor | undefined, dims: readonly number[]): boolean {
  return (
    !!tensor &&
    tensor.dims.length === dims.length &&
    dims.every((size, axis) => tensor.dims[axis] === size)
  );
}

/** Keep the first `length` tokens of a [1, heads, tokens, headSize] cache tensor. */
function trimCache(tensor: ort.Tensor, length: number): ort.Tensor {
  const [, heads, total, size] = tensor.dims;
  if (total === length) return tensor;
  const source = tensor.data as Float32Array;
  const data = new Float32Array(heads * length * size);
  for (let head = 0; head < heads; head++) {
    const start = head * total * size;
    data.set(source.subarray(start, start + length * size), head * length * size);
  }
  tensor.dispose();
  return new ort.Tensor('float32', data, [1, heads, length, size]);
}

export async function decodeScreen2tex(
  session: Screen2texDecoderSession,
  cross: Readonly<Record<string, ort.Tensor>>,
  shape: Screen2texDecoderShape,
  options: Screen2texDecodeOptions,
): Promise<Screen2texDecoded> {
  const { layers, heads, headSize, vocabularySize, maxLength, proposals: proposalCount } = shape;
  const { maxTokens: limit, guard, checkTimeout } = options;
  if (!Number.isInteger(limit) || limit < 1 || limit >= maxLength) {
    throw new RangeError(`maxTokens must be an integer between 1 and ${maxLength - 1}.`);
  }
  const cacheNames = Array.from({ length: layers }, (_, layer) => [
    `k${layer}`,
    `v${layer}`,
  ]).flat();
  let tokens: number[] = [];
  let logProbabilities: number[] = [];
  let finished = false;
  let trip: Screen2texGuardTrip | undefined;
  let nextGuardCheck = GUARD_FIRST_CHECK;
  let decoderRuns = 0;
  // The run's input: the last token, then the proposals for the positions after it.
  let block = [SCREEN2TEX_BOS];
  // Positions the cache holds: `<bos>` and the output, except the last token.
  let cached = 0;
  let past: Record<string, ort.Tensor> = {};
  for (const name of cacheNames) {
    past[`past_${name}`] = new ort.Tensor('float32', new Float32Array(0), [1, heads, 0, headSize]);
  }
  try {
    while (tokens.length < limit) {
      checkTimeout?.();
      const ids = new ort.Tensor('int64', BigInt64Array.from(block, BigInt), [1, block.length]);
      let outputs: Record<string, ort.Tensor>;
      try {
        outputs = await session.run({ ids, ...cross, ...past });
      } finally {
        ids.dispose();
      }
      decoderRuns++;
      const present: Record<string, ort.Tensor> = {};
      // The main head's choices and their log probabilities, up to the first one that is not
      // the token fed after it.
      const chosen: number[] = [];
      const chosenLogProbabilities: number[] = [];
      const proposed: number[] = [];
      try {
        const { logits, proposals } = outputs;
        for (const name of cacheNames) present[`past_${name}`] = outputs[`present_${name}`];
        if (
          !sameDims(logits, [1, block.length, vocabularySize]) ||
          logits.type !== 'float32' ||
          !sameDims(proposals, [1, block.length, proposalCount]) ||
          proposals.type !== 'int64' ||
          !cacheNames.every(
            (name) =>
              sameDims(present[`past_${name}`], [1, heads, cached + block.length, headSize]) &&
              present[`past_${name}`].type === 'float32',
          )
        ) {
          throw new Error(MODEL_ERROR);
        }
        const scores = logits.data as Float32Array;
        for (let position = 0; ; position++) {
          const offset = position * vocabularySize;
          let token = -1;
          let best = -Infinity;
          for (let candidate = 0; candidate < vocabularySize; candidate++) {
            if (scores[offset + candidate] > best) {
              best = scores[offset + candidate];
              token = candidate;
            }
          }
          if (token < 0 || !Number.isFinite(best)) throw new Error(MODEL_ERROR);
          let total = 0;
          for (let candidate = 0; candidate < vocabularySize; candidate++) {
            total += Math.exp(scores[offset + candidate] - best);
          }
          chosen.push(token);
          chosenLogProbabilities.push(-Math.log(total));
          // A proposal that equals the choice was right, so the output after it is valid too.
          if (position + 1 >= block.length || block[position + 1] !== token) break;
        }
        const last = chosen.length - 1;
        const data = proposals.data as BigInt64Array;
        for (let index = 0; index < proposalCount; index++) {
          const token = Number(data[last * proposalCount + index]);
          if (!Number.isInteger(token) || token < 0 || token >= vocabularySize) {
            throw new Error(MODEL_ERROR);
          }
          proposed.push(token);
        }
      } catch (error) {
        for (const name of cacheNames) outputs[`present_${name}`]?.dispose();
        throw error;
      } finally {
        outputs.logits?.dispose();
        outputs.proposals?.dispose();
        for (const tensor of Object.values(past)) tensor.dispose();
        past = {};
      }
      const end = chosen.indexOf(SCREEN2TEX_EOS);
      if (end >= 0) {
        for (const tensor of Object.values(present)) tensor.dispose();
        tokens.push(...chosen.slice(0, end));
        logProbabilities = [
          ...[...logProbabilities, ...chosenLogProbabilities.slice(0, end)].slice(0, limit),
          chosenLogProbabilities[end],
        ];
        finished = true;
        break;
      }
      tokens.push(...chosen);
      logProbabilities.push(...chosenLogProbabilities);
      // Keep the cache of the fed tokens that were accepted.
      cached += chosen.length;
      for (const [name, tensor] of Object.entries(present)) past[name] = trimCache(tensor, cached);
      // Proposals past the decoder's last position are left out.
      block = [chosen[chosen.length - 1], ...proposed].slice(0, maxLength - cached);
      if (guard && tokens.length >= nextGuardCheck) {
        nextGuardCheck = tokens.length + GUARD_EVERY;
        trip = guard(tokens);
        if (trip) break;
      }
    }
  } finally {
    for (const tensor of Object.values(past)) tensor.dispose();
  }
  // The last run can accept tokens past the limit.
  tokens = tokens.slice(0, limit);
  if (!finished) logProbabilities = logProbabilities.slice(0, limit);
  return { tokens, finished, guard: trip, logProbabilities, decoderRuns };
}
