import * as ort from 'onnxruntime-node';

type ExecutionProviders = NonNullable<ort.InferenceSession.SessionOptions['executionProviders']>;

// The autoregressive decoders start with zero-length KV caches, which CoreML cannot consume.
// ONNX Runtime's 0x008 flag limits CoreML to static-shape nodes; the CPU provider handles the rest.
const COREML_FLAG_ONLY_ALLOW_STATIC_INPUT_SHAPES = 0x008;

// Keep CPU as the portable baseline: CUDA requires NVIDIA hardware and optional multi-GB libraries.
// CoreML uses Apple's native CPU/GPU/Neural Engine stack without that CUDA payload.
// Request it only when available; CPU remains the fallback for unsupported model partitions.

export function executionProvidersFor(
  platform: NodeJS.Platform,
  backends: readonly { name: string }[],
): ExecutionProviders {
  return platform === 'darwin' && backends.some((backend) => backend.name === 'coreml')
    ? [{ name: 'coreml', coreMlFlags: COREML_FLAG_ONLY_ALLOW_STATIC_INPUT_SHAPES }, 'cpu']
    : ['cpu'];
}

/** Use CoreML for supported macOS model partitions while retaining CPU fallback. */
export function localExecutionProviders(): ExecutionProviders {
  return executionProvidersFor(process.platform, ort.listSupportedBackends());
}
