import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import type { GrayImage } from '../src/services/pillow-resample';
import { decodeScreen2tex, type Screen2texDecoderSession } from '../src/services/screen2tex-decode';
import {
  checkScreen2texGuard,
  latexTokens,
  repeatAtEnd,
  spacingRunAtEnd,
  type Screen2texGuardTrip,
} from '../src/services/screen2tex-guard';
import {
  SCREEN2TEX_DOWNLOAD_PAGE,
  SCREEN2TEX_FILES,
  SCREEN2TEX_REVISION,
  screen2texDownloadPage,
  screen2texFileUrl,
} from '../src/services/screen2tex-model';
import {
  borderMedian,
  decodeScreen2texImage,
  inkBox,
  isFlat,
  screen2texInput,
  screen2texTargetSize,
} from '../src/services/screen2tex-preprocess';
import {
  balanceLeftRight,
  closeOpen,
  rendersInKatex,
  repairScreen2texLatex,
  splitToAligned,
  textAccents,
} from '../src/services/screen2tex-repair';
import { createScreen2texTokenizer } from '../src/services/screen2tex-tokenizer';

test('screen2tex pins four files of one revision on both download hosts', () => {
  assert.equal(SCREEN2TEX_REVISION, '3319cbf24023f005d076999c6cc39e9e6ab71a3a');
  assert.deepEqual(SCREEN2TEX_FILES, [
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
  ]);
  const base = `wei2hu0/screen2tex-student-104m/resolve/${SCREEN2TEX_REVISION}`;
  assert.equal(
    screen2texFileUrl(SCREEN2TEX_FILES[0]),
    `https://huggingface.co/${base}/encoder.int8.onnx?download=true`,
  );
  assert.equal(
    screen2texFileUrl(SCREEN2TEX_FILES[3], 'hf-mirror'),
    `https://hf-mirror.com/${base}/vocab.json?download=true`,
  );
  assert.throws(() => screen2texFileUrl({ name: '../other.onnx', size: 1, sha256: '' }), /Unknown/);
  assert.equal(
    SCREEN2TEX_DOWNLOAD_PAGE,
    `https://huggingface.co/wei2hu0/screen2tex-student-104m/tree/${SCREEN2TEX_REVISION}`,
  );
  // The page for a manual download follows the download source, like the files.
  assert.equal(screen2texDownloadPage(), SCREEN2TEX_DOWNLOAD_PAGE);
  assert.equal(
    screen2texDownloadPage('hf-mirror'),
    `https://hf-mirror.com/wei2hu0/screen2tex-student-104m/tree/${SCREEN2TEX_REVISION}`,
  );
  const total = SCREEN2TEX_FILES.reduce((sum, file) => sum + file.size, 0);
  assert.ok(total > 170_000_000 && total < 171_000_000, 'the UI states about 170 MB');
});

function page(width: number, height: number, fill = 255): GrayImage {
  return { data: new Uint8Array(width * height).fill(fill), width, height };
}

/** Fill columns left..right-1 of rows top..bottom-1. */
function paint(
  image: GrayImage,
  left: number,
  top: number,
  right: number,
  bottom: number,
  value: number,
): GrayImage {
  for (let y = top; y < bottom; y++)
    image.data.fill(value, y * image.width + left, y * image.width + right);
  return image;
}

const box = (left: number, top: number, right: number, bottom: number) => ({
  left,
  top,
  right,
  bottom,
});

test('the background is the median of the border, whatever the inside holds', () => {
  assert.equal(borderMedian(page(4, 3, 200)), 200);
  assert.equal(borderMedian(paint(page(9, 9, 30), 1, 1, 8, 8, 220)), 30);
  // A formula touching the edge leaves most of the border as background.
  assert.equal(borderMedian(paint(page(40, 20), 0, 8, 12, 12, 0)), 255);
  // Six border values 10, 10, 10, 20, 20, 20: the two middle ones average to 15.
  assert.equal(borderMedian({ data: Uint8Array.of(10, 20), width: 2, height: 1 }), 15);
  assert.equal(borderMedian({ data: Uint8Array.of(10, 21), width: 2, height: 1 }), 15);
  assert.equal(borderMedian(page(1, 1, 7)), 7);
});

test('the ink box covers the 4×4 blocks with ink, plus 10% of its shorter side and 2 px', () => {
  // Ink in columns 13..18 and rows 9..11 lies in blocks spanning x 12..19, y 8..11.
  // The box is 8×4, so the margin is round(0.4) + 2 = 2.
  assert.deepEqual(inkBox(paint(page(40, 24), 13, 9, 19, 12, 0)), box(10, 6, 22, 14));
  // A 60×40 box gets round(4.0) + 2 = 6.
  assert.deepEqual(inkBox(paint(page(200, 120), 40, 40, 100, 80, 30)), box(34, 34, 106, 86));
  // Light ink on a dark page is found the same way.
  assert.deepEqual(inkBox(paint(page(40, 24, 20), 13, 9, 19, 12, 240)), box(10, 6, 22, 14));
  // An image without ink is kept whole.
  assert.deepEqual(inkBox(page(30, 20)), box(0, 0, 30, 20));
});

test('the margin of the ink box is rounded as Python rounds, halves to the even neighbour', () => {
  // An 8×8 box: round(0.8) + 2 = 3, where truncating would give 2.
  assert.deepEqual(inkBox(paint(page(40, 40), 16, 16, 24, 24, 0)), box(13, 13, 27, 27));
  // A 28×28 box: round(2.8) + 2 = 5.
  assert.deepEqual(inkBox(paint(page(60, 60), 16, 16, 44, 44, 0)), box(11, 11, 49, 49));
  // With a margin of 1/8 the shorter sides 4, 12 and 20 give 0.5, 1.5 and 2.5: 0, 2 and 2.
  assert.deepEqual(inkBox(paint(page(60, 60), 20, 20, 24, 24, 0), 0.125), box(18, 18, 26, 26));
  assert.deepEqual(inkBox(paint(page(60, 60), 20, 20, 32, 32, 0), 0.125), box(16, 16, 36, 36));
  assert.deepEqual(inkBox(paint(page(60, 60), 20, 20, 40, 40, 0), 0.125), box(16, 16, 44, 44));
});

test('a block is ink when it differs by more than 16 on average or by more than 48 in one pixel', () => {
  const whole = box(0, 0, 16, 16);
  const found = box(2, 2, 10, 10);
  const block = (value: number) => paint(page(16, 16, 200), 4, 4, 8, 8, value);
  assert.deepEqual(inkBox(block(184)), whole, 'a mean 16 away is still background');
  assert.deepEqual(inkBox(block(183)), found);
  assert.deepEqual(inkBox(block(217)), found);
  const pixel = (value: number) => paint(page(16, 16, 200), 5, 6, 6, 7, value);
  assert.deepEqual(inkBox(pixel(152)), whole, 'one pixel 48 away is still background');
  assert.deepEqual(inkBox(pixel(151)), found);
  assert.deepEqual(inkBox(pixel(249)), found);
  // The differences count without their sign: half a block 32 lighter and half 32 darker.
  const mixed = paint(paint(page(16, 16, 128), 4, 4, 8, 6, 160), 4, 6, 8, 8, 96);
  assert.deepEqual(inkBox(mixed), found);
});

test('the ink box is clipped to the image, and a block cut off by an edge counts as a whole one', () => {
  // 20×10: the last block row has two pixel rows. Ink in the bottom-right corner; its block
  // reaches to y 12, and the margin of 2 is clipped.
  assert.deepEqual(inkBox(paint(page(20, 10), 17, 8, 20, 10, 0)), box(14, 6, 20, 10));
  assert.deepEqual(inkBox(paint(page(3, 3), 0, 0, 1, 1, 0)), box(0, 0, 3, 3));
  // The eight pixels of a cut-off block are 20 away: 160 in all, a mean of 10 over 16 pixels.
  assert.deepEqual(inkBox(paint(page(20, 10, 200), 16, 8, 20, 10, 180)), box(0, 0, 20, 10));
  // 40 away is 320 in all, a mean of 20.
  assert.deepEqual(inkBox(paint(page(20, 10, 200), 16, 8, 20, 10, 160)), box(14, 6, 20, 10));
});

test('an image over 1 MP is searched on a reduced copy, with the margin in full-size pixels', () => {
  // 1.2 MP is reduced by 2: the ink is x 200..219, y 150..159 there, in blocks that are
  // x 400..439, y 296..319 at full size. That 40×24 box gets round(2.4) + 2 = 4.
  const large = paint(page(1200, 1000), 400, 300, 440, 320, 0);
  assert.deepEqual(inkBox(large), box(396, 292, 444, 324));
  // Exactly 1 MP is searched at full size: blocks x 400..439, y 300..319, margin 4.
  const exact = paint(page(1000, 1000), 400, 300, 440, 320, 0);
  assert.deepEqual(inkBox(exact), box(396, 296, 444, 324));
});

test('the target size scales to 80,000 px, at most 3×, at least 32 px high, at most 1,600 px wide', () => {
  assert.deepEqual(screen2texTargetSize(400, 200), [400, 200]);
  assert.deepEqual(screen2texTargetSize(800, 400), [400, 200]);
  assert.deepEqual(screen2texTargetSize(100, 50), [300, 150], 'enlarged at most three times');
  assert.deepEqual(screen2texTargetSize(1000, 20), [1600, 32], 'the width limit lowers the scale');
  assert.deepEqual(screen2texTargetSize(2000, 10), [1600, 8], 'the width limit wins over height');
  assert.deepEqual(screen2texTargetSize(1, 1), [32, 32], 'the height floor lifts the 3× limit');
  assert.deepEqual(screen2texTargetSize(3, 2000), [9, 6000]);
  assert.deepEqual(screen2texTargetSize(100000, 1), [1600, 1], 'never smaller than one pixel');
});

test('the target size rounds halves to the even neighbour, as Python does', () => {
  // The scale is exactly 0.5 and 625 × 0.5 = 312.5.
  assert.deepEqual(screen2texTargetSize(625, 512), [312, 256]);
  // The width limit gives 1600 / 8192 = 25/128 and 64 × 25/128 = 12.5.
  assert.deepEqual(screen2texTargetSize(8192, 64), [1600, 12]);
  // 1600 / 6400 = 1/4: heights 6 and 10 give 1.5 and 2.5, both 2.
  assert.deepEqual(screen2texTargetSize(6400, 6), [1600, 2]);
  assert.deepEqual(screen2texTargetSize(6400, 10), [1600, 2]);
  // 0.5 rounds to 0, which the one pixel minimum lifts.
  assert.deepEqual(screen2texTargetSize(6400, 2), [1600, 1]);
});

test('the input is cropped, resized, padded to multiples of 16 with the background and scaled to ±1', () => {
  // Ink blocks span x 100..299, y 60..139; the 200×80 box gets a margin of 10: 220×100.
  // Scale √(80000 / 22000) = 1.9069 gives 420×191, padded to 432×192.
  const input = screen2texInput(paint(page(400, 200), 100, 60, 300, 140, 0));
  assert.equal(input.width, 432);
  assert.equal(input.height, 192);
  assert.equal(input.data.length, 432 * 192);
  assert.equal(input.data[0], 1, 'the margin is white: 255 / 127.5 − 1');
  assert.equal(input.data[96 * 432 + 210], -1, 'the ink is black: 0 / 127.5 − 1');
  assert.equal(input.data[431], 1, 'padding on the right');
  assert.equal(input.data[191 * 432 + 5], 1, 'padding below the last image row');
  for (const value of input.data) assert.ok(value >= -1 && value <= 1);

  const dark = screen2texInput(paint(page(400, 200, 0), 100, 60, 300, 140, 255));
  assert.equal(dark.data[431], -1, 'a dark page is padded with its own background');
  assert.equal(dark.data[96 * 432 + 210], 1);

  // Gray 100 is 100 / 127.5 − 1, each operation rounded to single precision as numpy does.
  const gray = screen2texInput(paint(page(64, 64, 100), 20, 20, 40, 40, 0));
  assert.deepEqual([gray.width, gray.height], [96, 96]);
  assert.equal(gray.data[0], Math.fround(Math.fround(100 / 127.5) - 1));
});

test('the padding is the background of the resized crop, not of the whole image', () => {
  // A black band across the top of a white page. The crop is the band and 6 px of margin
  // below it, 200×46, so most of its border is black. It is resized to 590×136.
  const input = screen2texInput(paint(page(200, 120), 0, 0, 200, 40, 0));
  assert.deepEqual([input.width, input.height], [592, 144]);
  assert.equal(input.data[0], -1, 'the band');
  assert.equal(input.data[135 * 592 + 10], 1, 'the white margin in the last image row');
  assert.equal(input.data[140 * 592 + 10], -1, 'the padding below it is black');
  assert.equal(input.data[130 * 592 + 591], -1, 'and so is the padding beside it');
});

test('screenshots decode to grayscale with EXIF rotation applied and transparency on white', async () => {
  const transparent = await sharp({
    create: { width: 40, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite([
      {
        input: { create: { width: 10, height: 6, channels: 4, background: '#00cf23' } },
        left: 8,
        top: 4,
      },
    ])
    .png()
    .toBuffer();
  const image = await decodeScreen2texImage(transparent);
  assert.deepEqual([image.width, image.height], [40, 20]);
  assert.equal(image.data[0], 255, 'transparent pixels become white, not black');
  assert.equal(image.data[6 * 40 + 10], 126, 'Pillow turns RGB (0, 207, 35) into 126');
  assert.equal(isFlat(image), false);

  const rotated = await sharp({
    create: { width: 40, height: 20, channels: 3, background: '#ffffff' },
  })
    .composite([
      {
        input: { create: { width: 8, height: 8, channels: 3, background: '#000000' } },
        left: 2,
        top: 2,
      },
    ])
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 95 })
    .toBuffer();
  const upright = await decodeScreen2texImage(rotated);
  assert.deepEqual([upright.width, upright.height], [20, 40]);

  const blank = await sharp({
    create: { width: 30, height: 30, channels: 3, background: '#f0f0f0' },
  })
    .png()
    .toBuffer();
  assert.equal(isFlat(await decodeScreen2texImage(blank)), true);
  assert.equal(isFlat(paint(page(8, 8, 100), 2, 2, 3, 3, 103)), true, 'noise of three levels');
  assert.equal(isFlat(paint(page(8, 8, 100), 2, 2, 3, 3, 104)), false);
  await assert.rejects(decodeScreen2texImage(Buffer.alloc(0)), /截图为空/);
  await assert.rejects(decodeScreen2texImage(Buffer.from('not an image')), /无法读取截图/);
  await assert.rejects(decodeScreen2texImage(Buffer.alloc(25 * 1024 * 1024 + 1)), /超过 25 MB/);
});

// The layout of the real vocabulary: special tokens, ASCII 33..126, bytes 0x80..0xFF, LaTeX.
const VOCABULARY = [
  '<pad>',
  '<bos>',
  '<eos>',
  '<unk>',
  '<sp>',
  ...Array.from({ length: 94 }, (_, index) => String.fromCharCode(33 + index)),
  ...Array.from({ length: 128 }, (_, index) => `<0x${(128 + index).toString(16).toUpperCase()}>`),
  '\\frac',
  '\\alpha',
  '\\beta',
  '\\text',
  '\\,',
  '\\\\',
  '\\ ',
  '\\{',
  '\\quad',
  '\\begin{array}',
  '\\end{array}',
  'Ḍ',
];
const tokenizer = createScreen2texTokenizer({ version: 't1', tokens: VOCABULARY });
const ids = (...tokens: string[]) =>
  tokens.map((token) => {
    const id = VOCABULARY.indexOf(token);
    assert.ok(id >= 0, `${token} is in the test vocabulary`);
    return id;
  });

test('token ids follow the vocabulary order of the published model', () => {
  assert.equal(tokenizer.vocabularySize, VOCABULARY.length);
  assert.deepEqual(
    ids('<bos>', '<eos>', '<sp>', '!', '~', '<0x80>', '<0xFF>', '\\frac'),
    [1, 2, 4, 5, 98, 99, 226, 227],
  );
});

test('detokenization joins tokens and separates a control word from a following letter', () => {
  const text = (...tokens: string[]) => tokenizer.decode(ids(...tokens));
  assert.equal(text('\\frac', '{', 'a', '}', '{', 'b', '}'), String.raw`\frac{a}{b}`);
  assert.equal(text('\\alpha', 'x'), String.raw`\alpha x`, 'otherwise it would read \\alphax');
  assert.equal(text('\\alpha', 'X', 'y'), String.raw`\alpha Xy`);
  assert.equal(text('\\alpha', '\\beta'), String.raw`\alpha\beta`);
  assert.equal(text('\\alpha', '2'), String.raw`\alpha2`);
  assert.equal(text('\\alpha', '_', 'i'), String.raw`\alpha_i`);
  assert.equal(text('\\alpha', '<sp>', 'x'), String.raw`\alpha x`, 'a written space is enough');
  assert.equal(text('\\,', 'x'), String.raw`\,x`, 'a control symbol ends by itself');
  assert.equal(text('\\\\', 'x'), String.raw`\\x`);
  assert.equal(text('\\{', 'a'), String.raw`\{a`);
  assert.equal(text('\\ ', 'a'), String.raw`\ a`);
  assert.equal(
    text('\\begin{array}', '{', 'c', '}', 'a', '\\end{array}'),
    String.raw`\begin{array}{c}a\end{array}`,
  );
  assert.equal(text('a', '<sp>', '<sp>', 'b'), 'a  b');
  assert.equal(text('a', '\\ '), 'a\\ ', 'a control space at the end keeps its space');
});

test('byte tokens are decoded together as UTF-8, and only <pad> and <bos> add nothing', () => {
  const text = (...tokens: string[]) => tokenizer.decode(ids(...tokens));
  assert.equal(text('\\text', '{', '<0xC3>', '<0xA9>', '}'), String.raw`\text{é}`);
  assert.equal(text('<0xE4>', '<0xB8>', '<0xAD>', '<0xE6>', '<0x96>', '<0x87>'), '中文');
  assert.equal(text('<0xF0>', '<0x9D>', '<0x94>', '<0xB8>'), '𝔸');
  assert.equal(text('\\alpha', '<0xC3>', '<0xA9>', 'x'), String.raw`\alphaéx`);
  assert.equal(text('a', '<0xC3>', 'b'), 'a\ufffdb', 'an incomplete character is replaced');
  assert.equal(text('a', '<0xC3>'), 'a\ufffd', 'also at the end');
  assert.equal(text('<0xEF>', '<0xBB>', '<0xBF>', 'a'), '\ufeffa', 'a byte order mark is kept');
  assert.equal(text('<bos>', 'a', '<pad>', 'b'), 'ab');
  assert.equal(text('a', '<unk>', 'b'), 'a<unk>b', 'an unknown token is written as it is');
  assert.equal(text('a', '<eos>', 'b', '<eos>'), 'a', 'the output ends at the first <eos>');
  assert.equal(text('\\alpha', '<pad>', 'x'), String.raw`\alpha x`);
  assert.equal(text('\\alpha', 'Ḍ'), String.raw`\alphaḌ`, 'only ASCII letters extend a name');
  assert.equal(text(), '');
  assert.throws(() => tokenizer.decode([VOCABULARY.length]), RangeError);
  assert.throws(() => tokenizer.decode([-1]), RangeError);
  assert.throws(() => tokenizer.decode([1.5]), RangeError);
});

test('a vocabulary that is not the published layout is refused', () => {
  for (const vocabulary of [
    null,
    {},
    { tokens: 'abc' },
    { tokens: ['<pad>', '<bos>', '<eos>', '<unk>', '<sp>'] },
    { tokens: ['<pad>', '<eos>', '<bos>', '<unk>', '<sp>', 'a'] },
    { tokens: [...VOCABULARY, 'a'] },
    { tokens: [...VOCABULARY, 7] },
    { tokens: [...VOCABULARY, ''] },
  ]) {
    assert.throws(() => createScreen2texTokenizer(vocabulary), /vocabulary/);
  }
});

/** A formula of `count` terms without any repeat. */
const terms = (count: number) =>
  Array.from({ length: count }, (_, index) => `x_{${index}}`).join('+');

test('guard: the metric tokens are environment delimiters, control sequences and characters', () => {
  assert.deepEqual(latexTokens(String.raw`\frac{a}{b}`).tokens, [
    '\\frac',
    '{',
    'a',
    '}',
    '{',
    'b',
    '}',
  ]);
  assert.deepEqual(latexTokens('\\begin { array }{c}x\\end\n{array}').tokens, [
    '\\begin{array}',
    '{',
    'c',
    '}',
    'x',
    '\\end{array}',
  ]);
  assert.deepEqual(latexTokens(String.raw`\operatorname*{x} \\ \, \ a\ `).tokens, [
    '\\operatorname*',
    '{',
    'x',
    '}',
    '\\\\',
    '\\,',
    '\\ ',
    'a',
    '\\ ',
  ]);
  // A backslash at the end is a token of its own, and a character outside the BMP is one token.
  assert.deepEqual(latexTokens('a 𝔸\\').tokens, ['a', '𝔸', '\\']);
  assert.deepEqual(latexTokens('ab  c').ends, [1, 2, 5]);
  assert.deepEqual(latexTokens('').tokens, []);
});

test('guard: the longest back-to-back repeat at the end, by the tokens it spans', () => {
  const tokens = (text: string) => text.split('');
  const at = (text: string) => repeatAtEnd(tokens(text), text.length);
  assert.deepEqual(at('xyabababab'), [2, 4]);
  assert.deepEqual(at('xaaaa'), [1, 4]);
  // The repeat may end inside a copy: "abc" three times and "ab".
  assert.deepEqual(at('abcabcabcab'), [3, 3]);
  assert.deepEqual(at('abcd'), [0, 0]);
  assert.deepEqual(at('a'), [0, 0]);
  assert.deepEqual(at(''), [0, 0]);
  // Units of 1 and 2 span the same six tokens: the shorter one is reported.
  assert.deepEqual(at('aaaaaa'), [1, 6]);
  // Only the first `length` tokens count, and only units up to `maxUnit`.
  assert.deepEqual(repeatAtEnd(tokens('ababx'), 4), [2, 2]);
  assert.deepEqual(repeatAtEnd(tokens('abcabc'), 6, 2), [0, 0]);
});

test('guard: a run of spacing commands at the end is counted from where it starts', () => {
  assert.deepEqual(spacingRunAtEnd('a=b'), [0, 3]);
  assert.deepEqual(spacingRunAtEnd('a ~ ~ ~'), [3, 2]);
  assert.deepEqual(
    spacingRunAtEnd(String.raw`a\,\;\quad\qquad \hspace{1em}\kern 3pt\hskip-1.5 em~\ `),
    [9, 1],
  );
  // One partial command may follow the run; anything else ends it.
  assert.deepEqual(spacingRunAtEnd(String.raw`a\quad\quad\qu`), [2, 1]);
  assert.deepEqual(spacingRunAtEnd('a\\quad\\quad\\'), [2, 1]);
  assert.deepEqual(spacingRunAtEnd(String.raw`a\quad\quadx`), [1, 1], '\\quadx is not spacing');
  assert.deepEqual(spacingRunAtEnd(String.raw`a\quad\quad b`), [0, 13]);
  // As Python's `$`: one final newline may follow.
  assert.deepEqual(spacingRunAtEnd('a~~\\qu\n'), [2, 1]);
});

test('guard: 16 spacing commands at the end trip it, and the run is cut off', () => {
  assert.equal(checkScreen2texGuard(`a=b ${'~ '.repeat(15)}`), undefined);
  assert.deepEqual(checkScreen2texGuard(`a=b ${'~ '.repeat(16)}`), {
    reason: 'spacing_run',
    text: 'a=b',
    detail: '16 spacing commands',
  });
  assert.deepEqual(checkScreen2texGuard(`x${'\\quad'.repeat(20)}\\qu`), {
    reason: 'spacing_run',
    text: 'x',
    detail: '20 spacing commands',
  });
  assert.equal(checkScreen2texGuard(`${'~'.repeat(40)}x`), undefined, 'the run has ended');
  // What is left is trimmed as Python's rstrip does: U+0085 is a space there, U+FEFF is not.
  assert.equal(checkScreen2texGuard(`a\u0085${'~'.repeat(16)}`)?.text, 'a');
  assert.equal(checkScreen2texGuard(`a\ufeff${'~'.repeat(16)}`)?.text, 'a\ufeff');
});

test('guard: a unit of at most 32 tokens repeated over 256 tokens trips it, and one copy is kept', () => {
  assert.equal(checkScreen2texGuard(`A=${'0&'.repeat(127)}`), undefined, '254 tokens');
  assert.deepEqual(checkScreen2texGuard(`A=${'0&'.repeat(128)}`), {
    reason: 'repeat',
    text: 'A=0&',
    detail: '128 x 2 tokens',
  });
  // The output may stop inside a token: the repeat is also looked for without the last one.
  assert.deepEqual(checkScreen2texGuard(`${'0&'.repeat(128)}\\qu`), {
    reason: 'repeat',
    text: '0&',
    detail: '128 x 2 tokens',
  });
  // A unit of 32 tokens, eight times; a unit of 33 is not looked for.
  const unit = 'abcdefghijklmnopqrstuvwxyz012345';
  assert.deepEqual(checkScreen2texGuard(`\\alpha ${unit.repeat(8)}`), {
    reason: 'repeat',
    text: `\\alpha ${unit}`,
    detail: '8 x 32 tokens',
  });
  assert.equal(checkScreen2texGuard(unit.repeat(7)), undefined, '224 tokens');
  assert.equal(checkScreen2texGuard(`${unit}6`.repeat(12)), undefined, 'a unit of 33 tokens');
  // A long formula without a loop is left alone, and so is one that left its loop.
  assert.equal(checkScreen2texGuard(terms(400)), undefined);
  assert.equal(checkScreen2texGuard(`${'0&'.repeat(200)}${terms(3)}`), undefined);
});

test('guard: only the last 4,000 characters are searched, and the cut is placed in the whole text', () => {
  const start = `${terms(1500)}=𝔸`;
  assert.ok(start.length > 9000);
  assert.deepEqual(checkScreen2texGuard(`${start}\\\\ ${'0&'.repeat(200)}`), {
    reason: 'repeat',
    text: `${start}\\\\ 0&`,
    detail: '200 x 2 tokens',
  });
  // A repeat longer than the window is cut at the first copy the window holds.
  const cut = checkScreen2texGuard(`${start}${'0&'.repeat(3000)}`);
  assert.equal(cut?.detail, '2000 x 2 tokens');
  assert.equal(cut?.text, `${start}${'0&'.repeat(1001)}`);
});

const BOS = 1;
const EOS = 2;
const GARBAGE = 3;

/**
 * A decoder that "reads" `target`: after a correct prefix it predicts the next token, after a
 * wrong one garbage. The cache holds the token id of each position, so every run can check
 * that it received exactly the accepted tokens and nothing of a rejected proposal.
 */
function fakeDecoder(
  target: number[],
  propose: (correct: [number, number]) => [number, number],
  vocabularySize: number,
  maxLength = 1024,
) {
  const runs: number[][] = [];
  const session: Screen2texDecoderSession = {
    async run(feeds) {
      const fed = Array.from(feeds.ids.data as BigInt64Array, Number);
      const past = Array.from(feeds.past_k0.data as Float32Array);
      assert.deepEqual(feeds.ids.dims, [1, fed.length]);
      assert.deepEqual(feeds.past_k0.dims, [1, 1, past.length, 1]);
      assert.deepEqual(Array.from(feeds.past_v0.data as Float32Array), past);
      assert.deepEqual(Array.from(feeds.cross_k0.data as Float32Array), [0.5]);
      assert.ok(
        fed.length >= 1 && past.length + fed.length <= maxLength,
        'no position past the last',
      );
      assert.deepEqual(past, [BOS, ...target].slice(0, past.length), 'the cache is the output');
      assert.equal(fed[0], [BOS, ...target][past.length], 'the last token is fed first');
      runs.push(fed);
      const logits = new Float32Array(fed.length * vocabularySize);
      const proposals = new BigInt64Array(fed.length * 2);
      for (let position = 0; position < fed.length; position++) {
        const prefix = [...past, ...fed.slice(0, position + 1)];
        const correct = prefix.every((token, index) => token === [BOS, ...target][index]);
        const next = correct ? (target[prefix.length - 1] ?? EOS) : GARBAGE;
        logits[position * vocabularySize + next] = 8;
        const [first, second] = propose([
          target[prefix.length] ?? EOS,
          target[prefix.length + 1] ?? EOS,
        ]);
        proposals[position * 2] = BigInt(first);
        proposals[position * 2 + 1] = BigInt(second);
      }
      const present = Float32Array.from([...past, ...fed]);
      const cache = () => new ort.Tensor('float32', present.slice(), [1, 1, present.length, 1]);
      return {
        logits: new ort.Tensor('float32', logits, [1, fed.length, vocabularySize]),
        proposals: new ort.Tensor('int64', proposals, [1, fed.length, 2]),
        present_k0: cache(),
        present_v0: cache(),
      };
    },
  };
  return { session, runs };
}

const cross = () => ({
  cross_k0: new ort.Tensor('float32', Float32Array.of(0.5), [1, 1, 1, 1]),
  cross_v0: new ort.Tensor('float32', Float32Array.of(0.5), [1, 1, 1, 1]),
});
const shape = (vocabularySize: number, maxLength = 1024) => ({
  layers: 1,
  heads: 1,
  headSize: 1,
  vocabularySize,
  maxLength,
  proposals: 2,
});
const repeat = (unit: number[], times: number) => Array.from({ length: times }, () => unit).flat();
const distinct = (length: number, first = 100) =>
  Array.from({ length }, (_, index) => first + index);
const RIGHT = (correct: [number, number]) => correct;
const WRONG = (): [number, number] => [GARBAGE, GARBAGE];
const FIRST_RIGHT = ([first]: [number, number]): [number, number] => [first, GARBAGE];
const SECOND_RIGHT = ([, second]: [number, number]): [number, number] => [GARBAGE, second];

test('multi-token decoding gives the greedy output whatever the proposals are worth', async () => {
  const target = Array.from({ length: 10 }, (_, index) => 5 + ((index * 7) % 30));
  for (const [name, propose, expectedRuns] of [
    // One token from <bos>, then three per run; the last run finds <eos>.
    ['right', RIGHT, 5],
    ['wrong', WRONG, 11],
    // Two tokens per run after the first.
    ['first right', FIRST_RIGHT, 6],
    // A right second proposal is worthless after a wrong first one.
    ['second right', SECOND_RIGHT, 11],
  ] as const) {
    const { session, runs } = fakeDecoder(target, propose, 40);
    const decoded = await decodeScreen2tex(session, cross(), shape(40), { maxTokens: 1023 });
    assert.deepEqual(decoded.tokens, target, name);
    assert.equal(decoded.finished, true, name);
    assert.equal(decoded.guard, undefined, name);
    assert.equal(decoded.decoderRuns, expectedRuns, name);
    assert.equal(runs.length, expectedRuns, name);
    assert.deepEqual(runs[0], [BOS], 'the first run has no proposals to check');
    assert.ok(runs.slice(1).every((fed) => fed.length === 3));
    // Every output token and the final <eos> has a log probability: e^8 / (e^8 + 39).
    const expected = Math.log(Math.exp(8) / (Math.exp(8) + 39));
    assert.equal(decoded.logProbabilities.length, target.length + 1, name);
    for (const value of decoded.logProbabilities) assert.ok(Math.abs(value - expected) < 1e-9);
  }
});

test('right proposals are accepted up to the end of the output, and nothing after <eos> counts', async () => {
  for (const length of [1, 2, 3, 4, 9]) {
    const target = Array.from({ length }, (_, index) => 5 + index);
    const { session } = fakeDecoder(target, RIGHT, 40);
    const decoded = await decodeScreen2tex(session, cross(), shape(40), { maxTokens: 1023 });
    assert.deepEqual(decoded.tokens, target);
    assert.equal(decoded.finished, true);
    assert.equal(decoded.decoderRuns, 1 + Math.ceil(length / 3));
    assert.equal(decoded.logProbabilities.length, length + 1);
  }
  const empty = await decodeScreen2tex(fakeDecoder([], RIGHT, 40).session, cross(), shape(40), {
    maxTokens: 1023,
  });
  assert.deepEqual(empty.tokens, []);
  assert.equal(empty.finished, true);
  assert.equal(empty.logProbabilities.length, 1);
});

test('decoding stops at the token limit and never feeds past the last position', async () => {
  const target = distinct(40, 5);
  for (const propose of [RIGHT, WRONG, FIRST_RIGHT]) {
    // With right proposals the third run reaches seven tokens; five are kept.
    const limited = await decodeScreen2tex(
      fakeDecoder(target, propose, 60).session,
      cross(),
      shape(60),
      { maxTokens: 5 },
    );
    assert.deepEqual(limited.tokens, target.slice(0, 5));
    assert.equal(limited.finished, false);
    assert.equal(limited.guard, undefined);
    assert.equal(limited.logProbabilities.length, 5);
  }
  // Eight positions hold <bos> and seven tokens; the fake refuses anything beyond them.
  for (const [propose, lengths] of [
    [RIGHT, [1, 3, 3]],
    [FIRST_RIGHT, [1, 3, 3, 3]],
    // The last run has two positions left for its three tokens.
    [WRONG, [1, 3, 3, 3, 3, 3, 2]],
  ] as const) {
    const { session, runs } = fakeDecoder(target, propose, 60, 8);
    const full = await decodeScreen2tex(session, cross(), shape(60, 8), { maxTokens: 7 });
    assert.deepEqual(full.tokens, target.slice(0, 7));
    assert.equal(full.finished, false);
    assert.deepEqual(
      runs.map((fed) => fed.length),
      lengths,
    );
  }
  // An <eos> found by the run that passes the limit still ends the output.
  const short = distinct(6, 5);
  const ended = await decodeScreen2tex(fakeDecoder(short, RIGHT, 60).session, cross(), shape(60), {
    maxTokens: 5,
  });
  assert.deepEqual(ended.tokens, short.slice(0, 5));
  assert.equal(ended.finished, true);
  assert.equal(ended.logProbabilities.length, 6, 'five tokens and <eos>');
  for (const maxTokens of [0, 8, 1.5, NaN]) {
    await assert.rejects(
      decodeScreen2tex(fakeDecoder(target, RIGHT, 60, 8).session, cross(), shape(60, 8), {
        maxTokens,
      }),
      /maxTokens/,
    );
  }
});

test('the guard is asked once the output has 128 tokens, then every 32 tokens, and ends decoding', async () => {
  const target = distinct(300, 5);
  const trip: Screen2texGuardTrip = { reason: 'repeat', text: 'cut', detail: 'test' };
  for (const [propose, lengths] of [
    // One token per run.
    [WRONG, [128, 160, 192]],
    // Three tokens per run after the first: 130 is the first length from 128 on.
    [RIGHT, [130, 163, 196]],
  ] as const) {
    const asked: number[] = [];
    const decoded = await decodeScreen2tex(
      fakeDecoder(target, propose, 400).session,
      cross(),
      shape(400),
      {
        maxTokens: 1023,
        guard: (tokens) => {
          assert.deepEqual(tokens, target.slice(0, tokens.length));
          asked.push(tokens.length);
          return asked.length === 3 ? trip : undefined;
        },
      },
    );
    assert.deepEqual(asked, lengths);
    assert.equal(decoded.guard, trip);
    assert.equal(decoded.finished, false);
    assert.deepEqual(decoded.tokens, target.slice(0, lengths[2]));
    assert.equal(decoded.logProbabilities.length, lengths[2]);
  }
  // A guard that never trips changes nothing, and a short output never reaches it.
  let calls = 0;
  const guard = () => {
    calls++;
    return undefined;
  };
  const whole = await decodeScreen2tex(
    fakeDecoder(target, RIGHT, 400).session,
    cross(),
    shape(400),
    {
      maxTokens: 1023,
      guard,
    },
  );
  assert.deepEqual(whole.tokens, target);
  assert.equal(whole.finished, true);
  assert.equal(calls, 6, 'at 130, 163, 196, 229, 262 and 295 tokens');
  calls = 0;
  await decodeScreen2tex(fakeDecoder(distinct(127, 5), WRONG, 400).session, cross(), shape(400), {
    maxTokens: 1023,
    guard,
  });
  assert.equal(calls, 0);
});

test('a looping output is stopped by the guard and cut where the loop began', async () => {
  const guard = (tokens: readonly number[]) => checkScreen2texGuard(tokenizer.decode(tokens));
  const size = VOCABULARY.length;
  // "a" for ever: the checks at 128 to 224 tokens see too short a repeat, the one at 256 trips.
  const looping = await decodeScreen2tex(
    fakeDecoder(repeat(ids('a'), 600), WRONG, size).session,
    cross(),
    shape(size),
    { maxTokens: 1023, guard },
  );
  assert.equal(looping.finished, false);
  assert.equal(looping.tokens.length, 256);
  assert.deepEqual(looping.guard, { reason: 'repeat', text: 'a', detail: '256 x 1 tokens' });
  // With right proposals the lengths are 130, 163, 196, 229 and 262.
  const faster = await decodeScreen2tex(
    fakeDecoder(repeat(ids('a'), 600), RIGHT, size).session,
    cross(),
    shape(size),
    { maxTokens: 1023, guard },
  );
  assert.equal(faster.tokens.length, 262);
  assert.deepEqual(faster.guard, { reason: 'repeat', text: 'a', detail: '262 x 1 tokens' });
  // 100 tokens of formula, then "~" for ever: caught by the first check, at 128 tokens.
  const formula = Array.from({ length: 100 }, (_, index) => 'abcdefghijklmnopqrstuvw'[index % 23]);
  const spaced = await decodeScreen2tex(
    fakeDecoder([...ids(...formula), ...repeat(ids('~'), 300)], WRONG, size).session,
    cross(),
    shape(size),
    { maxTokens: 1023, guard },
  );
  assert.equal(spaced.tokens.length, 128);
  assert.deepEqual(spaced.guard, {
    reason: 'spacing_run',
    text: formula.join(''),
    detail: '28 spacing commands',
  });
});

test('decoding checks the timeout before each run and refuses malformed decoder output', async () => {
  const target = distinct(30, 5);
  const { session, runs } = fakeDecoder(target, WRONG, 60);
  let checks = 0;
  await assert.rejects(
    decodeScreen2tex(session, cross(), shape(60), {
      maxTokens: 1023,
      checkTimeout: () => {
        if (++checks === 4) throw new Error('too slow');
      },
    }),
    /too slow/,
  );
  assert.equal(runs.length, 3);

  const broken = (change: (outputs: Record<string, ort.Tensor>) => Record<string, ort.Tensor>) =>
    decodeScreen2tex(
      { run: async (feeds) => change(await fakeDecoder(target, RIGHT, 60).session.run(feeds)) },
      cross(),
      shape(60),
      { maxTokens: 1023 },
    );
  await assert.rejects(
    broken(({ logits, ...rest }) => ({
      ...rest,
      logits: new ort.Tensor('float32', logits.data as Float32Array, [1, 60, 1]),
    })),
    /screen2tex 模型文件不兼容/,
  );
  await assert.rejects(
    broken((outputs) => ({
      ...outputs,
      logits: new ort.Tensor('float32', new Float32Array(60).fill(NaN), [1, 1, 60]),
    })),
    /screen2tex 模型文件不兼容/,
  );
  await assert.rejects(
    broken((outputs) => ({
      ...outputs,
      proposals: new ort.Tensor('int64', BigInt64Array.of(5n, 60n), [1, 1, 2]),
    })),
    /screen2tex 模型文件不兼容/,
  );
  await assert.rejects(
    broken((outputs) =>
      Object.fromEntries(Object.entries(outputs).filter(([name]) => name !== 'present_v0')),
    ),
    /screen2tex 模型文件不兼容/,
  );
});

// The cases of the reference's tests/runtime/test_katex_repair.py.
test('repair: math accents become text accents inside text groups only', () => {
  assert.equal(
    textAccents(String.raw`\pi^{\text{pro\dot{e}t}}\dot{x}`),
    String.raw`\pi^{\text{pro\.{e}t}}\dot{x}`,
  );
  assert.equal(textAccents(String.raw`\text{a}\hat{b}`), String.raw`\text{a}\hat{b}`);
  assert.equal(
    textAccents(
      String.raw`\mbox{\acute{a}\grave{a}\hat{a}\tilde{a}\bar{a}\ddot{a}\breve{a}\check{a}}`,
    ),
    '\\mbox{\\\'{a}\\`{a}\\^{a}\\~{a}\\={a}\\"{a}\\u{a}\\v{a}}',
  );
  assert.equal(
    textAccents(String.raw`\textbf{a{\dot{b}}c}\dot{d}`),
    String.raw`\textbf{a{\.{b}}c}\dot{d}`,
  );
  // \textnormal is not one of the reference's text commands, and \text needs a brace group.
  assert.equal(textAccents(String.raw`\textnormal{\dot{a}}`), String.raw`\textnormal{\dot{a}}`);
  assert.equal(textAccents(String.raw`\text\dot{a}`), String.raw`\text\dot{a}`);
  assert.equal(
    textAccents(String.raw`\text{\constructor\vec{a}}`),
    String.raw`\text{\constructor\vec{a}}`,
  );
});

test('repair: split becomes aligned', () => {
  assert.equal(
    splitToAligned(String.raw`\begin{split}a&=b&c\end{split}`),
    String.raw`\begin{aligned}a&=b&c\end{aligned}`,
  );
  assert.equal(
    splitToAligned(String.raw`\begin{split}a\end{split}+\begin{split}b\end{split}`),
    String.raw`\begin{aligned}a\end{aligned}+\begin{aligned}b\end{aligned}`,
  );
});

test('repair: \\left and \\right are balanced in groups, cells and environments', () => {
  assert.equal(balanceLeftRight(String.raw`\left| x`), String.raw`\left| x\right.`);
  assert.equal(balanceLeftRight(String.raw`x \right)`), String.raw`\left.x \right)`);
  assert.equal(
    balanceLeftRight(String.raw`\frac{\left(a}{b}`),
    String.raw`\frac{\left(a\right.}{b}`,
  );
  assert.equal(
    balanceLeftRight(String.raw`\begin{array}{cc}\left( a & b\end{array}`),
    String.raw`\begin{array}{cc}\left( a \right.& b\end{array}`,
  );
  assert.equal(
    balanceLeftRight(String.raw`\begin{array}{c}a\end{array}\right\}`),
    String.raw`\left.\begin{array}{c}a\end{array}\right\}`,
  );
  const balanced = String.raw`\left(\frac{a}{b}\right)`;
  assert.equal(balanceLeftRight(balanced), balanced);
  // A row ends a cell too, and each unmatched \right opens at the start of its own cell.
  assert.equal(
    balanceLeftRight(String.raw`\begin{cases}\left(a\\b\right)\right]&c\end{cases}`),
    String.raw`\begin{cases}\left(a\right.\\\left.\left.b\right)\right]&c\end{cases}`,
  );
  // Without a column specification the group after \begin{...} is content.
  assert.equal(
    balanceLeftRight(String.raw`\begin{matrix}{\left(a}\end{matrix}`),
    String.raw`\begin{matrix}{\left(a\right.}\end{matrix}`,
  );
});

test('repair: braces and environments left open are closed, innermost first', () => {
  assert.equal(closeOpen(String.raw`\begin{array}{c`), String.raw`\begin{array}{c}\end{array}`);
  assert.equal(closeOpen(String.raw`x^{2`), String.raw`x^{2}`);
  const closed = String.raw`\begin{array}{c}a\end{array}`;
  assert.equal(closeOpen(closed), closed);
  assert.equal(
    closeOpen(String.raw`\begin{cases}\frac{1}{\sqrt{2`),
    String.raw`\begin{cases}\frac{1}{\sqrt{2}}\end{cases}`,
  );
  // An \end closes what was left open inside its environment; a stray } or \end changes nothing.
  assert.equal(
    closeOpen(String.raw`\begin{array}{c}\frac{a\end{array}+{b`),
    String.raw`\begin{array}{c}\frac{a\end{array}+{b}`,
  );
  assert.equal(closeOpen(String.raw`a}\end{cases}`), String.raw`a}\end{cases}`);
  // The string itself is kept, with a backslash at its end.
  assert.equal(closeOpen('{a\\'), '{a\\}');
});

test('the KaTeX check is the reference one: display mode, with the bundled KaTeX', () => {
  assert.equal(rendersInKatex(String.raw`x=\frac{-b\pm\sqrt{b^{2}-4ac}}{2a}`), true);
  assert.equal(rendersInKatex(String.raw`\begin{aligned}a&=b\\c&=d\end{aligned}`), true);
  assert.equal(rendersInKatex(String.raw`\begin{align}a&=b\end{align}`), true, 'display only');
  assert.equal(rendersInKatex(''), true);
  assert.equal(rendersInKatex(String.raw`\frac{a}{b`), false);
  assert.equal(rendersInKatex(String.raw`\left(x`), false);
  assert.equal(rendersInKatex(String.raw`\notacommand`), false);
});

test('repair: the failures seen in the model’s outputs render after it', () => {
  for (const [broken, latex, repairs] of [
    [
      // \left without \right
      String.raw`\left|\frac{1}{n}\log|T|-H(W|P)|\leq\epsilon_{n}.`,
      String.raw`\left|\frac{1}{n}\log|T|-H(W|P)|\leq\epsilon_{n}.\right.`,
      ['balance_left_right'],
    ],
    [
      // \right without \left
      String.raw`\begin{array}{c}v(0)=0\end{array}\right\}`,
      String.raw`\left.\begin{array}{c}v(0)=0\end{array}\right\}`,
      ['balance_left_right'],
    ],
    [
      // a math accent in text mode
      String.raw`\pi_{1}^{\text{pro\dot{e}t}}(V_{N},x)`,
      String.raw`\pi_{1}^{\text{pro\.{e}t}}(V_{N},x)`,
      ['text_accents'],
    ],
    [
      // too many & for split
      String.raw`\begin{split}a&=b&=c\\d&=e&=f\end{split}`,
      String.raw`\begin{aligned}a&=b&=c\\d&=e&=f\end{aligned}`,
      ['split_to_aligned'],
    ],
    [
      // cut by the loop guard
      String.raw`\begin{array}{cccc}1&`,
      String.raw`\begin{array}{cccc}1&\end{array}`,
      ['close_open'],
    ],
    [
      // The steps add up, each on the result of the one before.
      String.raw`\begin{split}\left(a&=b&=\text{\dot{c}`,
      String.raw`\begin{aligned}\left(a\right.&=b&=\text{\.{c}}\end{aligned}`,
      ['text_accents', 'split_to_aligned', 'balance_left_right', 'close_open'],
    ],
  ] as const) {
    assert.equal(rendersInKatex(broken), false, broken);
    assert.deepEqual(repairScreen2texLatex(broken), { latex, repairs }, broken);
    assert.equal(rendersInKatex(latex), true, latex);
  }
});

test('repair: a formula that renders is not touched, and one no step rescues is returned as it is', () => {
  for (const latex of [
    String.raw`x=\frac{-b\pm\sqrt{b^{2}-4ac}}{2a}`,
    String.raw`\left(\frac{a}{b}\right)`,
    '',
  ]) {
    assert.deepEqual(repairScreen2texLatex(latex), { latex, repairs: [] });
  }
  let checks = 0;
  repairScreen2texLatex(String.raw`\left(x`, () => {
    checks++;
    return true;
  });
  assert.equal(checks, 1, 'a formula that renders is checked once');

  // \frac with one argument: no step fixes it.
  const hopeless = String.raw`x^{\frac9}`;
  assert.deepEqual(repairScreen2texLatex(hopeless), { latex: hopeless, repairs: [] });
  // Every step that changes the formula is checked; a step that changes nothing is not.
  const attempts: string[] = [];
  const result = repairScreen2texLatex(String.raw`\left(\frac{a}{b`, (latex) => {
    attempts.push(latex);
    return false;
  });
  assert.deepEqual(result, { latex: String.raw`\left(\frac{a}{b`, repairs: [] });
  assert.deepEqual(attempts, [
    String.raw`\left(\frac{a}{b`,
    String.raw`\left(\frac{a}{b\right.`,
    String.raw`\left(\frac{a}{b\right.}`,
  ]);
});
