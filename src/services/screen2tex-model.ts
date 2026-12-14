import type { ModelSource } from '../shared/types';
import { MODEL_HOSTS, type ModelFile } from './mfr-model';

// screen2tex student, the 104M size (wei2hu0/screen2tex-student-104m, CC BY-NC-SA 4.0): an
// encoder-decoder in int8 ONNX. Every file is pinned by revision, size and
// SHA-256, so a mirror cannot change what is installed. The repository's plain decoder
// (decoder.int8.onnx) is not installed: the engine decodes with decoder_mtp.int8.onnx.
export const SCREEN2TEX_REPOSITORY = 'wei2hu0/screen2tex-student-104m';
export const SCREEN2TEX_REVISION = '3319cbf24023f005d076999c6cc39e9e6ab71a3a';
/** The page with the model files, on the download source chosen in Settings. */
export const screen2texDownloadPage = (source: ModelSource = 'huggingface'): string =>
  `${MODEL_HOSTS[source]}/${SCREEN2TEX_REPOSITORY}/tree/${SCREEN2TEX_REVISION}`;
export const SCREEN2TEX_DOWNLOAD_PAGE = screen2texDownloadPage();
export const SCREEN2TEX_FILES: readonly ModelFile[] = [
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

export function screen2texFileUrl(file: ModelFile, source: ModelSource = 'huggingface'): string {
  const known = SCREEN2TEX_FILES.find((item) => item.name === file.name);
  if (!known) throw new Error('Unknown screen2tex model file.');
  return `${MODEL_HOSTS[source]}/${SCREEN2TEX_REPOSITORY}/resolve/${SCREEN2TEX_REVISION}/${known.remotePath ?? known.name}?download=true`;
}
