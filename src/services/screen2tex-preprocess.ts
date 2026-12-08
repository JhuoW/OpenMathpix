import sharp from 'sharp';
import { pythonRound, reduce, resizeBilinear, rgbToGray, type GrayImage } from './pillow-resample';

// Image preprocessing of the screen2tex student, the counterpart of s2t/student/preprocess.py:
// grayscale, crop to the ink, scale to a fixed area, pad to the model's stride. The numbers come
// from student_onnx.json and the steps from the model card. Where the card leaves a detail
// open, the choice made here is marked "UNVERIFIED": it has not been compared with the Python
// reference and is the first place to look when an output differs.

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

const BLOCK = 4;
const BLOCK_MEAN_DIFFERENCE = 16;
const PIXEL_DIFFERENCE = 48;
const MARGIN_PIXELS = 2;
const SEARCH_PIXELS = 1_000_000;
const NO_FORMULA = '截图中没有可辨认的公式，请重新框选公式区域。';

export interface Box {
  left: number;
  top: number;
  /** Exclusive. */
  right: number;
  /** Exclusive. */
  bottom: number;
}

/**
 * The median border pixel: the middle of the top and bottom rows and the left and right columns.
 * UNVERIFIED: the corners count in both a row and a column, an even count takes the mean of the
 * two middle values as numpy.median does, and a half is dropped.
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
 * The box of 4×4 blocks that hold ink, widened by 10% of its shorter side plus 2 px and clipped
 * to the image. A block is ink if its mean differs from the background by more than 16, or any
 * of its pixels by more than 48. Returns undefined when no block is ink.
 * UNVERIFIED: blocks cut off by the right and bottom edges count with the pixels they have, and
 * the margin is truncated to whole pixels.
 */
export function inkBox(image: GrayImage, background: number): Box | undefined {
  const { data, width, height } = image;
  let left = Infinity;
  let top = Infinity;
  let right = -1;
  let bottom = -1;
  for (let blockTop = 0; blockTop < height; blockTop += BLOCK) {
    const blockBottom = Math.min(height, blockTop + BLOCK);
    for (let blockLeft = 0; blockLeft < width; blockLeft += BLOCK) {
      const blockRight = Math.min(width, blockLeft + BLOCK);
      let sum = 0;
      let ink = false;
      for (let y = blockTop; y < blockBottom && !ink; y++) {
        for (let x = blockLeft; x < blockRight; x++) {
          const value = data[y * width + x];
          sum += value;
          if (Math.abs(value - background) > PIXEL_DIFFERENCE) {
            ink = true;
            break;
          }
        }
      }
      const pixels = (blockBottom - blockTop) * (blockRight - blockLeft);
      if (!ink && Math.abs(sum - background * pixels) <= BLOCK_MEAN_DIFFERENCE * pixels) continue;
      if (blockLeft < left) left = blockLeft;
      if (blockTop < top) top = blockTop;
      if (blockRight > right) right = blockRight;
      if (blockBottom > bottom) bottom = blockBottom;
    }
  }
  if (right < 0) return undefined;
  const margin =
    Math.floor(SCREEN2TEX_PREPROCESS.crop_margin * Math.min(right - left, bottom - top)) +
    MARGIN_PIXELS;
  return {
    left: Math.max(0, left - margin),
    top: Math.max(0, top - margin),
    right: Math.min(width, right + margin),
    bottom: Math.min(height, bottom + margin),
  };
}

/**
 * Where to crop. An image over 1 MP is searched on a copy reduced with Pillow's box filter and
 * the box is scaled back. An image without ink is kept whole.
 * UNVERIFIED: the reduction factor is the smallest that brings the copy to 1 MP or less, the
 * margin is added on the reduced copy, and the background comes from the full image.
 */
export function cropBox(image: GrayImage, background: number): Box {
  const whole = { left: 0, top: 0, right: image.width, bottom: image.height };
  const pixels = image.width * image.height;
  if (pixels <= SEARCH_PIXELS) return inkBox(image, background) ?? whole;
  const factor = Math.ceil(Math.sqrt(pixels / SEARCH_PIXELS));
  const box = inkBox(reduce(image, factor), background);
  if (!box) return whole;
  return {
    left: box.left * factor,
    top: box.top * factor,
    right: Math.min(image.width, box.right * factor),
    bottom: Math.min(image.height, box.bottom * factor),
  };
}

/**
 * The size the cropped image is resized to: scale to an area of 80,000 px, at most 3×, then
 * raise the scale so the height reaches 32 px and lower it so the width stays within 1,600 px.
 * Both sides are rounded as Python's round() does, halves to the even neighbour.
 */
export function screen2texTargetSize(width: number, height: number): [number, number] {
  const { area, max_upscale, min_height, max_width } = SCREEN2TEX_PREPROCESS;
  let scale = Math.min(Math.sqrt(area / (width * height)), max_upscale);
  scale = Math.max(scale, min_height / height);
  scale = Math.min(scale, max_width / width);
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

/**
 * Crop to the ink, resize with Pillow's bilinear filter, pad on the right and bottom to
 * multiples of 16 with the background, and scale pixels to p / 127.5 − 1.
 */
export function screen2texInput(image: GrayImage): Screen2texInput {
  const background = borderMedian(image);
  const cropped = crop(image, cropBox(image, background));
  const [targetWidth, targetHeight] = screen2texTargetSize(cropped.width, cropped.height);
  const resized = resizeBilinear(cropped, targetWidth, targetHeight);
  const { stride } = SCREEN2TEX_PREPROCESS;
  const width = Math.ceil(targetWidth / stride) * stride;
  const height = Math.ceil(targetHeight / stride) * stride;
  const scaled = Float32Array.from({ length: 256 }, (_, value) => value / 127.5 - 1);
  const data = new Float32Array(width * height).fill(scaled[background]);
  for (let y = 0; y < targetHeight; y++) {
    for (let x = 0; x < targetWidth; x++) {
      data[y * width + x] = scaled[resized.data[y * targetWidth + x]];
    }
  }
  return { data, width, height };
}

/**
 * Decode a screenshot to Pillow's "L" image: apply the EXIF orientation, flatten transparency
 * onto white, and ignore any embedded colour profile, as Pillow does.
 */
export async function decodeScreen2texImage(image: Buffer): Promise<GrayImage> {
  if (!Buffer.isBuffer(image) || image.length === 0) {
    throw new Error('截图为空，请重新框选公式。');
  }
  if (image.length > 25 * 1024 * 1024) {
    throw new Error('截图文件超过 25 MB，请缩小框选范围。');
  }
  let gray: GrayImage;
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
    gray = rgbToGray(data, info.width, info.height);
  } catch {
    throw new Error('无法读取截图，请使用有效的 PNG/JPEG 图片并缩小框选范围。');
  }
  let minimum = 255;
  let maximum = 0;
  for (let index = 0; index < gray.data.length; index++) {
    const value = gray.data[index];
    if (value < minimum) minimum = value;
    if (value > maximum) maximum = value;
  }
  // A flat image holds nothing to read; the model would only invent a formula.
  if (maximum - minimum < 4) throw new Error(NO_FORMULA);
  return gray;
}
