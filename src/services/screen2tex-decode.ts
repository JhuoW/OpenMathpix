import * as ort from 'onnxruntime-node';
import { SCREEN2TEX_BOS, SCREEN2TEX_EOS } from './screen2tex-tokenizer';

// Greedy decoding with the multi-token heads and the loop guard of the screen2tex student, the
// counterparts of ids_mtp in s2t/runtime/student_onnx.py and of s2t/runtime/guard.py. They
// follow the model card. "UNVERIFIED" marks what the card leaves open and has not been
// compared with the Python reference.

const GUARD_FIRST_CHECK = 128;
const GUARD_INTERVAL = 32;
const GUARD_MAX_UNIT = 32;
const GUARD_MIN_REPEATS = 4;
const GUARD_MIN_SPAN = 256;
const GUARD_SPACING_RUN = 16;

/**
 * True when the output has run into a loop: it ends with a unit of at most 32 tokens repeated
 * at least 4 times over at least 256 tokens, or with 16 spacing commands in a row.
 * UNVERIFIED: both are looked for at the end of the output only.
 */
export function isLooping(
  tokens: readonly number[],
  isSpacing: (token: number) => boolean,
): boolean {
  const length = tokens.length;
  let spacing = 0;
  while (spacing < length && isSpacing(tokens[length - 1 - spacing])) spacing++;
  if (spacing >= GUARD_SPACING_RUN) return true;
  for (let unit = 1; unit <= GUARD_MAX_UNIT; unit++) {
    // Every token that equals the one a unit earlier extends the repetition by one.
    let span = unit;
    while (span < length && tokens[length - 1 - span] === tokens[length - 1 - span + unit]) span++;
    const repeats = Math.floor(span / unit);
    if (repeats >= GUARD_MIN_REPEATS && repeats * unit >= GUARD_MIN_SPAN) return true;
  }
  return false;
}

/** The guard looks once the output has 128 tokens, then every 32 tokens. */
export function loopGuardDue(length: number): boolean {
  return length >= GUARD_FIRST_CHECK && length % GUARD_INTERVAL === 0;
}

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
  isSpacing: (token: number) => boolean;
  /** Called before each decoder run; throws to abandon the recognition. */
  checkTimeout?: () => void;
  /** False decodes one token per run, the plain greedy decoding the proposals must reproduce. */
  useProposals?: boolean;
}

export interface Screen2texDecoded {
  tokens: number[];
  /** Why decoding ended: `<eos>`, the loop guard, or the token limit. */
  stop: 'eos' | 'loop' | 'length';
  /** Sum of log probabilities of the chosen tokens, including `<eos>` when it ended the output. */
  logProbability: number;
  /** Number of probabilities in `logProbability`. */
  scored: number;
  lowestProbability: number;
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

/**
 * Greedy decoding from `<bos>`. Each run feeds the last token together with the tokens proposed
 * for the positions after it. The proposals that equal the greedy choices are kept, the next
 * greedy token is added, and the cache is trimmed to the accepted tokens, so the result is that
 * of decoding one token at a time, in fewer runs.
 * UNVERIFIED: the first run feeds `<bos>` alone, and proposals that would pass the last
 * position are left out. The weights are quantized per run, so a different grouping of tokens
 * into runs can change a nearly tied choice.
 */
export async function decodeScreen2tex(
  session: Screen2texDecoderSession,
  cross: Readonly<Record<string, ort.Tensor>>,
  shape: Screen2texDecoderShape,
  options: Screen2texDecodeOptions,
): Promise<Screen2texDecoded> {
  const { layers, heads, headSize, vocabularySize, maxLength, proposals: proposalCount } = shape;
  const { maxTokens, isSpacing, checkTimeout, useProposals = true } = options;
  if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens >= maxLength) {
    throw new RangeError(`maxTokens must be an integer between 1 and ${maxLength - 1}.`);
  }
  const cacheNames = Array.from({ length: layers }, (_, layer) => [
    `k${layer}`,
    `v${layer}`,
  ]).flat();
  const tokens: number[] = [];
  let stop: Screen2texDecoded['stop'] | undefined;
  let logProbability = 0;
  let scored = 0;
  let lowestProbability = 1;
  let decoderRuns = 0;
  // The run's input: the last token, then the proposals for the positions after it.
  let feed = [SCREEN2TEX_BOS];
  // Tokens the cache holds: `<bos>` and the output, except the last token.
  let cached = 0;
  let past: Record<string, ort.Tensor> = {};
  for (const name of cacheNames) {
    past[`past_${name}`] = new ort.Tensor('float32', new Float32Array(0), [1, heads, 0, headSize]);
  }
  try {
    while (!stop) {
      checkTimeout?.();
      if (cached + feed.length > maxLength) feed = feed.slice(0, maxLength - cached);
      const ids = new ort.Tensor('int64', BigInt64Array.from(feed, BigInt), [1, feed.length]);
      let outputs: Record<string, ort.Tensor>;
      try {
        outputs = await session.run({ ids, ...cross, ...past });
      } finally {
        ids.dispose();
      }
      decoderRuns++;
      const present: Record<string, ort.Tensor> = {};
      let accepted = 0;
      let next = -1;
      const proposed: number[] = [];
      try {
        const { logits, proposals } = outputs;
        for (const name of cacheNames) present[`past_${name}`] = outputs[`present_${name}`];
        if (
          !sameDims(logits, [1, feed.length, vocabularySize]) ||
          logits.type !== 'float32' ||
          !sameDims(proposals, [1, feed.length, proposalCount]) ||
          proposals.type !== 'int64' ||
          !cacheNames.every(
            (name) =>
              sameDims(present[`past_${name}`], [1, heads, cached + feed.length, headSize]) &&
              present[`past_${name}`].type === 'float32',
          )
        ) {
          throw new Error(MODEL_ERROR);
        }
        const scores = logits.data as Float32Array;
        for (;;) {
          // The greedy token after the fed token at `accepted`, and its softmax probability.
          const offset = accepted * vocabularySize;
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
          const probability = 1 / total;
          logProbability += Math.log(probability);
          scored++;
          lowestProbability = Math.min(lowestProbability, probability);
          if (token === SCREEN2TEX_EOS) {
            stop = 'eos';
            break;
          }
          tokens.push(token);
          if (loopGuardDue(tokens.length) && isLooping(tokens, isSpacing)) {
            stop = 'loop';
            break;
          }
          if (tokens.length >= maxTokens) {
            stop = 'length';
            break;
          }
          if (accepted + 1 < feed.length && feed[accepted + 1] === token) {
            // The proposal was right, so the output computed after it is valid too.
            accepted++;
            continue;
          }
          next = token;
          break;
        }
        if (!stop && useProposals) {
          const data = proposals.data as BigInt64Array;
          for (let index = 0; index < proposalCount; index++) {
            const token = Number(data[accepted * proposalCount + index]);
            if (!Number.isInteger(token) || token < 0 || token >= vocabularySize) {
              throw new Error(MODEL_ERROR);
            }
            proposed.push(token);
          }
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
      if (stop) {
        for (const tensor of Object.values(present)) tensor.dispose();
        break;
      }
      // Keep the cache of the last token and of the accepted proposals only.
      cached += accepted + 1;
      for (const [name, tensor] of Object.entries(present)) past[name] = trimCache(tensor, cached);
      feed = [next, ...proposed];
    }
  } finally {
    for (const tensor of Object.values(past)) tensor.dispose();
  }
  return { tokens, stop, logProbability, scored, lowestProbability, decoderRuns };
}
