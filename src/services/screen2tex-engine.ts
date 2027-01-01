import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import * as ort from 'onnxruntime-node';
import type { MfrEngine, MfrRecognitionOptions, MfrRecognitionResult } from './mfr-engine';
import { decodeScreen2tex } from './screen2tex-decode';
import { checkScreen2texGuard } from './screen2tex-guard';
import { localExecutionProviders } from './onnx-execution-providers';
import {
  decodeScreen2texImage,
  isFlat,
  SCREEN2TEX_PREPROCESS,
  screen2texInput,
} from './screen2tex-preprocess';
import { repairScreen2texLatex, type Screen2texRepair } from './screen2tex-repair';
import { createScreen2texTokenizer, type Screen2texTokenizer } from './screen2tex-tokenizer';

// The screen2tex student (wei2hu0/screen2tex-student-104m, CC BY-NC-SA 4.0) on the CPU: a port
// of its Python runtime (OnnxStudent in s2t/runtime/student_onnx.py, with multi-token decoding
// and the loop guard), followed by the KaTeX check and repair. Preprocessing, decoding, the
// guard, detokenization and the repair each live in the screen2tex-* module named after it.
// The layer, head and length figures come from the model's student_onnx.json, so the engine
// runs the other published sizes of the student as well; the app pins this one.
const ENCODER_FILE = 'encoder.int8.onnx';
const DECODER_FILE = 'decoder_mtp.int8.onnx';
const CONFIG_FILE = 'student_onnx.json';
const VOCABULARY_FILE = 'vocab.json';
const INTRA_OP_THREADS = 4;
const DEFAULT_TIMEOUT_MS = 60_000;
const MODEL_ERROR = 'screen2tex 模型文件不兼容或已损坏，请重新下载模型。';
const NO_FORMULA = '截图中没有可辨认的公式，请重新框选公式区域。';

export interface Screen2texRecognitionOptions extends MfrRecognitionOptions {
  /**
   * Return what the Python runtime returns for every image: also an output that is empty or
   * was cut by the loop guard or the token limit, and whatever a blank image decodes into. The
   * app leaves this off and reports those as the other engines do.
   */
  allowIncomplete?: boolean;
}

export interface Screen2texRecognitionResult extends MfrRecognitionResult {
  /** The Python runtime's output, before the KaTeX repair; `latex` is the repaired formula. */
  unrepairedLatex: string;
  repairs: Screen2texRepair[];
  /**
   * `loop` (the guard cut the output where it began to repeat) and `length` (the token limit)
   * mark an output that is probably incomplete.
   */
  stopReason: 'eos' | 'loop' | 'length';
  decoderRuns: number;
}

export interface Screen2texEngine extends MfrEngine {
  recognize(
    image: Buffer,
    options?: Screen2texRecognitionOptions,
  ): Promise<Screen2texRecognitionResult>;
}

async function readJson(path: string): Promise<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse(await readFile(path, 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(MODEL_ERROR);
    return value as Record<string, unknown>;
  } catch {
    throw new Error(MODEL_ERROR);
  }
}

function sameNames(actual: readonly string[], expected: readonly string[]): boolean {
  return actual.length === expected.length && expected.every((name) => actual.includes(name));
}

function disposeAll(tensors: Iterable<ort.Tensor | undefined>): void {
  for (const tensor of tensors) tensor?.dispose();
}

export async function createScreen2texEngine(modelDir: string): Promise<Screen2texEngine> {
  const [config, vocabulary] = await Promise.all([
    readJson(join(modelDir, CONFIG_FILE)),
    readJson(join(modelDir, VOCABULARY_FILE)),
  ]);
  let tokenizer: Screen2texTokenizer;
  try {
    tokenizer = createScreen2texTokenizer(vocabulary);
  } catch {
    throw new Error(MODEL_ERROR);
  }
  const { layers, heads, d_head: headSize, max_len: maxLength, mtp: proposals } = config;
  const preprocess = (config.preprocess ?? {}) as Record<string, unknown>;
  if (
    config.tokenizer !== VOCABULARY_FILE ||
    ![layers, heads, headSize, maxLength, proposals].every(
      (value) => Number.isInteger(value) && (value as number) > 0,
    ) ||
    Object.keys(preprocess).length !== Object.keys(SCREEN2TEX_PREPROCESS).length ||
    !Object.entries(SCREEN2TEX_PREPROCESS).every(([key, value]) => preprocess[key] === value)
  ) {
    throw new Error(MODEL_ERROR);
  }
  const shape = {
    layers: layers as number,
    heads: heads as number,
    headSize: headSize as number,
    vocabularySize: tokenizer.vocabularySize,
    maxLength: maxLength as number,
    proposals: proposals as number,
  };
  const maxTokens = shape.maxLength - 1;
  const indices = Array.from({ length: shape.layers }, (_, layer) => layer);
  const crossNames = indices.flatMap((layer) => [`cross_k${layer}`, `cross_v${layer}`]);
  const sessionOptions: ort.InferenceSession.SessionOptions = {
    executionProviders: localExecutionProviders(),
    intraOpNumThreads: INTRA_OP_THREADS,
    interOpNumThreads: 1,
    executionMode: 'sequential',
    graphOptimizationLevel: 'all',
  };
  let encoder: ort.InferenceSession | undefined;
  let decoder: ort.InferenceSession | undefined;
  try {
    encoder = await ort.InferenceSession.create(join(modelDir, ENCODER_FILE), sessionOptions);
    decoder = await ort.InferenceSession.create(join(modelDir, DECODER_FILE), sessionOptions);
    if (
      !sameNames(encoder.inputNames, ['img']) ||
      !sameNames(encoder.outputNames, crossNames) ||
      !sameNames(decoder.inputNames, [
        'ids',
        ...indices.flatMap((layer) => [`past_k${layer}`, `past_v${layer}`]),
        ...crossNames,
      ]) ||
      !sameNames(decoder.outputNames, [
        'logits',
        'proposals',
        ...indices.flatMap((layer) => [`present_k${layer}`, `present_v${layer}`]),
      ])
    ) {
      throw new Error(MODEL_ERROR);
    }
  } catch {
    await Promise.allSettled([encoder?.release(), decoder?.release()]);
    throw new Error(MODEL_ERROR);
  }
  const encoderSession = encoder;
  const decoderSession = decoder;
  let disposed = false;
  let active: Promise<Screen2texRecognitionResult> | undefined;
  let releasing: Promise<void> | undefined;

  function checkOptions(options: MfrRecognitionOptions) {
    const limit = options.maxTokens ?? maxTokens;
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isInteger(limit) || limit < 1 || limit > maxTokens) {
      throw new Error(`screen2tex maxTokens must be an integer between 1 and ${maxTokens}.`);
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 300_000) {
      throw new Error('screen2tex timeoutMs must be greater than 0 and no more than 300000.');
    }
    return { limit, timeoutMs };
  }

  async function recognize(
    image: Buffer,
    options: Screen2texRecognitionOptions,
  ): Promise<Screen2texRecognitionResult> {
    const { limit, timeoutMs } = checkOptions(options);
    const started = performance.now();
    const checkTimeout = () => {
      if (performance.now() - started > timeoutMs) {
        throw new Error('本地公式识别超时，请缩小截图范围或减少公式长度后重试。');
      }
    };
    const gray = await decodeScreen2texImage(image);
    if (!options.allowIncomplete && isFlat(gray)) throw new Error(NO_FORMULA);
    const input = screen2texInput(gray);
    const pixels = new ort.Tensor('float32', input.data, [1, 1, input.height, input.width]);
    let encoded: ort.InferenceSession.ReturnType | undefined;
    try {
      checkTimeout();
      encoded = await encoderSession.run({ img: pixels });
      const cross: Record<string, ort.Tensor> = {};
      for (const name of crossNames) {
        const tensor = encoded[name] as ort.Tensor | undefined;
        if (
          !tensor ||
          tensor.type !== 'float32' ||
          tensor.dims.length !== 4 ||
          tensor.dims[1] !== shape.heads ||
          tensor.dims[3] !== shape.headSize
        ) {
          throw new Error(MODEL_ERROR);
        }
        cross[name] = tensor;
      }
      const decoded = await decodeScreen2tex(
        { run: (feeds) => decoderSession.run(feeds) as Promise<Record<string, ort.Tensor>> },
        cross,
        shape,
        {
          maxTokens: limit,
          guard: (tokens) => checkScreen2texGuard(tokenizer.decode(tokens)),
          checkTimeout,
        },
      );
      // A tripped guard gives the text cut where the loop started, not the decoded tokens.
      const unrepairedLatex = decoded.guard?.text ?? tokenizer.decode(decoded.tokens);
      const stopReason = decoded.finished ? 'eos' : decoded.guard ? 'loop' : 'length';
      if (!options.allowIncomplete) {
        // A loop is what text, code and interface screenshots decode into.
        if (stopReason === 'loop') throw new Error(NO_FORMULA);
        if (stopReason === 'length') {
          throw new Error(`公式输出超过 ${limit} 个 token，结果可能不完整，请分别框选较短的公式。`);
        }
        if (!unrepairedLatex.trim()) {
          throw new Error('没有识别到公式，请框选清晰的单个公式后重试。');
        }
      }
      const repaired = repairScreen2texLatex(unrepairedLatex);
      const { logProbabilities } = decoded;
      let sum = 0;
      let lowest = 0;
      for (const value of logProbabilities) {
        sum += value;
        if (value < lowest) lowest = value;
      }
      return {
        // Not trimmed: a control space at the end ("\ ") would lose its space.
        latex: repaired.latex,
        unrepairedLatex,
        repairs: repaired.repairs,
        stopReason,
        decoderRuns: decoded.decoderRuns,
        tokenCount: decoded.tokens.length,
        confidence: Math.exp(sum / logProbabilities.length),
        lowestTokenProbability: Math.exp(lowest),
        elapsedMs: performance.now() - started,
      };
    } finally {
      pixels.dispose();
      if (encoded) disposeAll(Object.values(encoded) as ort.Tensor[]);
    }
  }

  return {
    async recognize(image, options = {}) {
      if (disposed) throw new Error('screen2tex 引擎已关闭，请重新启用本地识别。');
      if (active) throw new Error('screen2tex 正在识别另一张截图，请稍候再试。');
      active = recognize(image, options);
      try {
        return await active;
      } finally {
        active = undefined;
      }
    },
    dispose() {
      if (!releasing) {
        disposed = true;
        releasing = (async () => {
          await active?.catch(() => undefined);
          const results = await Promise.allSettled([
            encoderSession.release(),
            decoderSession.release(),
          ]);
          for (const result of results) if (result.status === 'rejected') throw result.reason;
        })();
      }
      return releasing;
    },
  };
}
