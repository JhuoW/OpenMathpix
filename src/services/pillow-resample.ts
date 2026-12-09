// Bit-exact ports of the Pillow 13 routines that the screen2tex preprocessing depends on, for
// 8-bit single-channel images: the RGB to L conversion (Convert.c), Image.resize with
// Resampling.BILINEAR (Resample.c) and Image.reduce (Reduce.c). The model was trained on
// Pillow's output and one differing pixel can change a token, so these follow the C sources
// operation by operation instead of using sharp's resize. Pillow is distributed under the
// MIT-CMU licence; see THIRD_PARTY_NOTICES.md.

export interface GrayImage {
  data: Uint8Array;
  width: number;
  height: number;
}

/** Pillow's "L" conversion: L = (R*19595 + G*38470 + B*7471 + 0x8000) >> 16. */
export function rgbToGray(rgb: Uint8Array, width: number, height: number): GrayImage {
  const data = new Uint8Array(width * height);
  for (let pixel = 0, offset = 0; pixel < data.length; pixel++, offset += 3) {
    data[pixel] =
      (rgb[offset] * 19595 + rgb[offset + 1] * 38470 + rgb[offset + 2] * 7471 + 0x8000) >> 16;
  }
  return { data, width, height };
}

/** Python's round() for a non-negative number: halves go to the even neighbour. */
export function pythonRound(value: number): number {
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (fraction < 0.5) return floor;
  if (fraction > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

const PRECISION_BITS = 22;

interface Coefficients {
  /** Weights per output pixel. */
  size: number;
  /** First source pixel and weight count for each output pixel. */
  bounds: Int32Array;
  /** Weights in 22-bit fixed point, `size` per output pixel. */
  weights: Int32Array;
}

/**
 * precompute_coeffs and normalize_coeffs_8bpc for the triangle filter over a whole axis. The
 * filter is one source pixel wide when enlarging and widens with the shrink factor.
 */
function coefficients(inSize: number, outSize: number): Coefficients {
  const scale = inSize / outSize;
  const filterScale = Math.max(scale, 1);
  const support = filterScale;
  const size = Math.ceil(support) * 2 + 1;
  const bounds = new Int32Array(outSize * 2);
  const weights = new Int32Array(outSize * size);
  const row = new Float64Array(size);
  const inverse = 1 / filterScale;
  for (let out = 0; out < outSize; out++) {
    const center = (out + 0.5) * scale;
    let first = Math.trunc(center - support + 0.5);
    if (first < 0) first = 0;
    let last = Math.trunc(center + support + 0.5);
    if (last > inSize) last = inSize;
    const count = last - first;
    let total = 0;
    for (let x = 0; x < count; x++) {
      const distance = Math.abs((x + first - center + 0.5) * inverse);
      const weight = distance < 1 ? 1 - distance : 0;
      row[x] = weight;
      total += weight;
    }
    for (let x = 0; x < count; x++) {
      const weight = total !== 0 ? row[x] / total : row[x];
      // The triangle filter has no negative lobes, so only the rounding for positive weights applies.
      weights[out * size + x] = Math.trunc(0.5 + weight * (1 << PRECISION_BITS));
    }
    bounds[out * 2] = first;
    bounds[out * 2 + 1] = count;
  }
  return { size, bounds, weights };
}

const clip8 = (value: number) => (value < 0 ? 0 : value > 255 ? 255 : value);

function resampleHorizontal(source: GrayImage, outWidth: number): GrayImage {
  const { size, bounds, weights } = coefficients(source.width, outWidth);
  const data = new Uint8Array(outWidth * source.height);
  for (let y = 0; y < source.height; y++) {
    const line = y * source.width;
    for (let out = 0; out < outWidth; out++) {
      const first = line + bounds[out * 2];
      const count = bounds[out * 2 + 1];
      const weight = out * size;
      let sum = 1 << (PRECISION_BITS - 1);
      for (let x = 0; x < count; x++) sum += source.data[first + x] * weights[weight + x];
      data[y * outWidth + out] = clip8(sum >> PRECISION_BITS);
    }
  }
  return { data, width: outWidth, height: source.height };
}

function resampleVertical(source: GrayImage, outHeight: number): GrayImage {
  const { size, bounds, weights } = coefficients(source.height, outHeight);
  const { width } = source;
  const data = new Uint8Array(width * outHeight);
  for (let out = 0; out < outHeight; out++) {
    const first = bounds[out * 2];
    const count = bounds[out * 2 + 1];
    const weight = out * size;
    for (let x = 0; x < width; x++) {
      let sum = 1 << (PRECISION_BITS - 1);
      for (let y = 0; y < count; y++) {
        sum += source.data[(first + y) * width + x] * weights[weight + y];
      }
      data[out * width + x] = clip8(sum >> PRECISION_BITS);
    }
  }
  return { data, width, height: outHeight };
}

/**
 * Image.resize((width, height), Resampling.BILINEAR) on an "L" image: two passes, the second
 * over the 8-bit result of the first, so their order changes pixels. As Pillow 12 and later,
 * the vertical pass comes first when the height shrinks by more than twice what the width
 * does (Pillow 11 always started with the horizontal pass). A pass is skipped when that
 * dimension is unchanged.
 */
export function resizeBilinear(source: GrayImage, width: number, height: number): GrayImage {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError('The resized image must be at least one pixel in each direction.');
  }
  const shrink = source.height - height;
  const horizontalFirst = !(shrink > 0 && shrink > (source.width - width) * 2);
  let result = source;
  if (horizontalFirst && width !== source.width) result = resampleHorizontal(result, width);
  if (height !== source.height) result = resampleVertical(result, height);
  if (!horizontalFirst && width !== source.width) result = resampleHorizontal(result, width);
  return result === source ? { ...source, data: source.data.slice() } : result;
}

/** division_UINT32(divider, 8): 2^32 / (256 * divider) in single precision, truncated. */
function reduceMultiplier(divider: number): number {
  return Math.trunc(Math.fround(4294967296 / Math.fround(256 * divider)));
}

/**
 * Image.reduce(factor) on an "L" image: each output pixel is the rounded mean of a
 * factor×factor block, and the last column and row average the pixels that remain.
 */
export function reduce(source: GrayImage, factor: number): GrayImage {
  if (!Number.isInteger(factor) || factor < 1) {
    throw new RangeError('The reduction factor must be a positive integer.');
  }
  if (factor === 1) return { ...source, data: source.data.slice() };
  const width = Math.ceil(source.width / factor);
  const height = Math.ceil(source.height / factor);
  const data = new Uint8Array(width * height);
  const lastColumns = source.width - (width - 1) * factor;
  for (let y = 0; y < height; y++) {
    const top = y * factor;
    const rows = Math.min(factor, source.height - top);
    const multiplier = reduceMultiplier(rows * factor);
    const lastMultiplier = reduceMultiplier(rows * lastColumns);
    for (let x = 0; x < width; x++) {
      const left = x * factor;
      const columns = x === width - 1 ? lastColumns : factor;
      // Starts at Pillow's rounding amend, half the block area.
      let sum = Math.floor((rows * columns) / 2);
      for (let yy = top; yy < top + rows; yy++) {
        const line = yy * source.width;
        for (let xx = left; xx < left + columns; xx++) sum += source.data[line + xx];
      }
      // (sum * multiplier) >> 24 in unsigned 32-bit arithmetic; the product stays below 2^32.
      data[y * width + x] = Math.floor(
        (sum * (x === width - 1 ? lastMultiplier : multiplier)) / 16777216,
      );
    }
  }
  return { data, width, height };
}
