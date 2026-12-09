import sharp from 'sharp';
import { pythonRound, reduce, resizeBilinear, rgbToGray, type GrayImage } from './pillow-resample';

// Image preprocessing of the screen2tex student, a port of s2t/student/preprocess.py: grayscale,
// crop to the ink, scale to the pixel budget, pad to the model's stride. Each function follows
// its Python counterpart operation by operation, because one differing pixel can change a token.

/** The `preprocess` block of student_onnx.json; the engine refuses a model that disagrees. */
export const SCREEN2TEX_PREPROCESS = {
  area: 80000,
  max_area: 0,
  max_upscale: 3,
  min_height: 32,
  max_width: 1600,
  stride: 16,
  crop: true,
  crop_margin: 0.1,
} as const;

const INK_BLOCK = 4; // ink is found on 4×4 blocks: faint specks and pixel noise don't count
const INK_MEAN = 16; // a block is ink if its mean differs from the background by more than this
const INK_PEAK = 48; // or any of its pixels by more than this
const INK_MAX_PIXELS = 1_000_000; // larger images (photos) are searched on a reduced copy

export interface Box {
  left: number;
  top: number;
  /** Exclusive. */
  right: number;
  /** Exclusive. */
  bottom: number;
}

/**
 * The background: `int(np.median(...))` of the top and bottom rows and the left and right
 * columns. The corners count in both a row and a column, and the mean of the two middle values
 * loses its half.
 */
export function borderMedian(image: GrayImage): number {
  const { data, width, height } = image;
  const histogram = new Uint32Array(256);
  for (let x = 0; x < width; x++) {
    histogram[data[x]]++;
    histogram[data[(height - 1) * width + x]]++;
  }
  for (let y = 0; y < height; y++) {
    histogram[data[y * width]]++;
    histogram[data[y * width + width - 1]]++;
  }
  const count = 2 * (width + height);
  // The two middle values of the sorted border, at ranks count/2 - 1 and count/2.
  let seen = 0;
  let lower = -1;
  for (let value = 0; value < 256; value++) {
    seen += histogram[value];
    if (lower < 0 && seen >= count / 2) lower = value;
    if (seen >= count / 2 + 1) return Math.floor((lower + value) / 2);
  }
  return lower;
}

/**
 * `ink_box`: the box of the ink, plus `margin` times its smaller side and 2 px, clipped to the
 * image; the whole image when nothing differs from the background. Ink is found on 4×4 blocks:
 * a block is ink if it differs from the background by more than 16 on average or by more than
 * 48 in one pixel. An image over 1 MP is searched on a copy reduced as `Image.reduce` does,
 * and the background is the border median of that copy.
 */
export function inkBox(image: GrayImage, margin: number = SCREEN2TEX_PREPROCESS.crop_margin): Box {
  const factor = Math.max(1, Math.ceil(Math.sqrt((image.width * image.height) / INK_MAX_PIXELS)));
  const searched = factor > 1 ? reduce(image, factor) : image;
  const { data, width, height } = searched;
  const background = borderMedian(searched);
  let firstColumn = Infinity;
  let lastColumn = -1;
  let firstRow = Infinity;
  let lastRow = -1;
  for (let top = 0, row = 0; top < height; top += INK_BLOCK, row++) {
    const bottom = Math.min(height, top + INK_BLOCK);
    for (let left = 0, column = 0; left < width; left += INK_BLOCK, column++) {
      const right = Math.min(width, left + INK_BLOCK);
      let sum = 0;
      let peak = 0;
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const difference = Math.abs(data[y * width + x] - background);
          sum += difference;
          if (difference > peak) peak = difference;
        }
      }
      // Python pads the image to whole blocks with the background, so a block cut off by the
      // right or bottom edge still divides its sum by all 16 pixels.
      if (sum <= INK_MEAN * INK_BLOCK * INK_BLOCK && peak <= INK_PEAK) continue;
      if (column < firstColumn) firstColumn = column;
      if (column > lastColumn) lastColumn = column;
      if (row < firstRow) firstRow = row;
      if (row > lastRow) lastRow = row;
    }
  }
  if (lastRow < 0) return { left: 0, top: 0, right: image.width, bottom: image.height };
  // Block positions in pixels of the full image; the last block may reach past its edge, and
  // the margin is taken from that unclipped box.
  const scale = INK_BLOCK * factor;
  const left = firstColumn * scale;
  const right = (lastColumn + 1) * scale;
  const top = firstRow * scale;
  const bottom = (lastRow + 1) * scale;
  const pad = pythonRound(margin * Math.min(right - left, bottom - top)) + 2;
  return {
    left: Math.max(0, left - pad),
    top: Math.max(0, top - pad),
    right: Math.min(image.width, right + pad),
    bottom: Math.min(image.height, bottom + pad),
  };
}

/**
 * `target_size`: scale to an area of 80,000 px, at most 3×; then a height of at least 32 px and
 * a width of at most 1,600 px. Both sides are rounded as Python's round() does, halves to the
 * even neighbour. The published model has no `max_area`, so that branch of the Python function
 * is never taken.
 */
export function screen2texTargetSize(width: number, height: number): [number, number] {
  const { area, max_upscale, min_height, max_width } = SCREEN2TEX_PREPROCESS;
  let scale = Math.min(Math.sqrt(area / (width * height)), max_upscale);
  if (height * scale < min_height) scale = min_height / height;
  if (width * scale > max_width) scale = max_width / width;
  return [Math.max(1, pythonRound(width * scale)), Math.max(1, pythonRound(height * scale))];
}

function crop(image: GrayImage, box: Box): GrayImage {
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  if (width === image.width && height === image.height) return image;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const start = (y + box.top) * image.width + box.left;
    data.set(image.data.subarray(start, start + width), y * width);
  }
  return { data, width, height };
}

export interface Screen2texInput {
  /** The `img` tensor, [1, 1, height, width]. */
  data: Float32Array;
  width: number;
  height: number;
}

// numpy computes `a.astype(np.float32) / 127.5 - 1.0` in single precision, rounding after the
// division and again after the subtraction.
const SCALED = Float32Array.from({ length: 256 }, (_, value) =>
  Math.fround(Math.fround(value / 127.5) - 1),
);

/**
 * `prepare` and `OnnxStudent.pixels`: crop to the ink, resize with Pillow's bilinear filter,
 * pad on the right and bottom to multiples of 16 with the background of the resized image, and
 * scale pixels to p / 127.5 − 1.
 */
export function screen2texInput(image: GrayImage): Screen2texInput {
  const cropped = crop(image, inkBox(image));
  const [targetWidth, targetHeight] = screen2texTargetSize(cropped.width, cropped.height);
  const resized = resizeBilinear(cropped, targetWidth, targetHeight);
  const background = borderMedian(resized);
  const { stride } = SCREEN2TEX_PREPROCESS;
  const width = Math.ceil(targetWidth / stride) * stride;
  const height = Math.ceil(targetHeight / stride) * stride;
  const data = new Float32Array(width * height).fill(SCALED[background]);
  for (let y = 0; y < targetHeight; y++) {
    for (let x = 0; x < targetWidth; x++) {
      data[y * width + x] = SCALED[resized.data[y * targetWidth + x]];
    }
  }
  return { data, width, height };
}

/**
 * Decode a screenshot to Pillow's "L" image. Colour images go through raw RGB and Pillow's
 * luma formula; an embedded colour profile is ignored, as Pillow ignores it. Two steps go
 * beyond the reference's `Image.open(...).convert("L")`, for what users snip and drop: the
 * EXIF orientation is applied, and transparency is flattened onto white.
 */
export async function decodeScreen2texImage(image: Buffer): Promise<GrayImage> {
  if (!Buffer.isBuffer(image) || image.length === 0) {
    throw new Error('截图为空，请重新框选公式。');
  }
  if (image.length > 25 * 1024 * 1024) {
    throw new Error('截图文件超过 25 MB，请缩小框选范围。');
  }
  try {
    const { data, info } = await sharp(image, {
      limitInputPixels: 40_000_000,
      failOn: 'error',
      ignoreIcc: true,
    })
      .rotate()
      .flatten({ background: '#ffffff' })
      .toColourspace('srgb')
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 3 || data.length !== info.width * info.height * 3) {
      throw new Error('Unexpected channels');
    }
    return rgbToGray(data, info.width, info.height);
  } catch {
    throw new Error('无法读取截图，请使用有效的 PNG/JPEG 图片并缩小框选范围。');
  }
}

/** True for an image of one flat tone: nothing to read, and the model would invent a formula. */
export function isFlat(image: GrayImage): boolean {
  let minimum = 255;
  let maximum = 0;
  for (let index = 0; index < image.data.length; index++) {
    const value = image.data[index];
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
  }
  return maximum - minimum < 4;
}
