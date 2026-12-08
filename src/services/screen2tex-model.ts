import type { ModelSource } from '../shared/types';
import { MODEL_HOSTS, type ModelFile } from './mfr-model';

// screen2tex student (wei2hu0/screen2tex-student, CC BY-NC-SA 4.0, non-commercial): a small
// encoder-decoder in int8 ONNX. Every file is pinned by revision, size and SHA-256, so a
// mirror cannot change what is installed.
export const SCREEN2TEX_REPOSITORY = 'wei2hu0/screen2tex-student';
export const SCREEN2TEX_REVISION = '7f2e73044ef2d8cc642a85ff9288bf97fd02454a';
export const SCREEN2TEX_DOWNLOAD_PAGE = `https://huggingface.co/${SCREEN2TEX_REPOSITORY}/tree/${SCREEN2TEX_REVISION}`;
export const SCREEN2TEX_FILES: readonly ModelFile[] = [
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

export function screen2texFileUrl(file: ModelFile, source: ModelSource = 'huggingface'): string {
  const known = SCREEN2TEX_FILES.find((item) => item.name === file.name);
  if (!known) throw new Error('Unknown screen2tex model file.');
  return `${MODEL_HOSTS[source]}/${SCREEN2TEX_REPOSITORY}/resolve/${SCREEN2TEX_REVISION}/${known.remotePath ?? known.name}?download=true`;
}
