import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import type { GrayImage } from '../src/services/pillow-resample';
import {
  decodeScreen2tex,
  isLooping,
  loopGuardDue,
  type Screen2texDecoderSession,
} from '../src/services/screen2tex-decode';
import {
  SCREEN2TEX_DOWNLOAD_PAGE,
  SCREEN2TEX_FILES,
  SCREEN2TEX_REVISION,
  screen2texFileUrl,
} from '../src/services/screen2tex-model';
import {
  borderMedian,
  cropBox,
  decodeScreen2texImage,
  inkBox,
  screen2texInput,
  screen2texTargetSize,
} from '../src/services/screen2tex-preprocess';
import {
  balanceGroups,
  rendersInKatex,
  repairScreen2texLatex,
  replaceSplit,
  replaceTextAccents,
} from '../src/services/screen2tex-repair';
import { createScreen2texTokenizer } from '../src/services/screen2tex-tokenizer';

test('screen2tex pins four files of one revision on both download hosts', () => {
  assert.equal(SCREEN2TEX_REVISION, '7f2e73044ef2d8cc642a85ff9288bf97fd02454a');
  assert.deepEqual(SCREEN2TEX_FILES, [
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
  ]);
  const base = `wei2hu0/screen2tex-student/resolve/${SCREEN2TEX_REVISION}`;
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
    `https://huggingface.co/wei2hu0/screen2tex-student/tree/${SCREEN2TEX_REVISION}`,
  );
  const total = SCREEN2TEX_FILES.reduce((sum, file) => sum + file.size, 0);
  assert.ok(total > 39_000_000 && total < 40_000_000, 'the UI states about 40 MB');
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
  // The box is 8×4, so the margin is floor(0.4) + 2 = 2.
  assert.deepEqual(inkBox(paint(page(40, 24), 13, 9, 19, 12, 0), 255), {
    left: 10,
    top: 6,
    right: 22,
    bottom: 14,
  });
  // A 60×40 box gets floor(4.0) + 2 = 6.
  assert.deepEqual(inkBox(paint(page(200, 120), 40, 40, 100, 80, 30), 255), {
    left: 34,
    top: 34,
    right: 106,
    bottom: 86,
  });
  // Light ink on a dark page is found the same way.
  assert.deepEqual(inkBox(paint(page(40, 24, 20), 13, 9, 19, 12, 240), 20), {
    left: 10,
    top: 6,
    right: 22,
    bottom: 14,
  });
});

test('a block is ink when its mean differs by more than 16 or one pixel by more than 48', () => {
  const block = (value: number) => paint(page(16, 16, 200), 4, 4, 8, 8, value);
  assert.equal(inkBox(block(184), 200), undefined, 'a mean 16 away is still background');
  assert.deepEqual(inkBox(block(183), 200), { left: 2, top: 2, right: 10, bottom: 10 });
  assert.deepEqual(inkBox(block(217), 200), { left: 2, top: 2, right: 10, bottom: 10 });
  const pixel = (value: number) => paint(page(16, 16, 200), 5, 6, 6, 7, value);
  assert.equal(inkBox(pixel(152), 200), undefined, 'one pixel 48 away is still background');
  assert.deepEqual(inkBox(pixel(151), 200), { left: 2, top: 2, right: 10, bottom: 10 });
  assert.deepEqual(inkBox(pixel(249), 200), { left: 2, top: 2, right: 10, bottom: 10 });
  assert.equal(inkBox(page(16, 16, 200), 200), undefined);
});

test('the ink box is clipped to the image and counts blocks cut off by its edges', () => {
  // 20×10: the last block row has two pixel rows. Ink in the bottom-right corner.
  assert.deepEqual(inkBox(paint(page(20, 10), 17, 8, 20, 10, 0), 255), {
    left: 14,
    top: 6,
    right: 20,
    bottom: 10,
  });
  assert.deepEqual(inkBox(paint(page(3, 3), 0, 0, 1, 1, 0), 255), {
    left: 0,
    top: 0,
    right: 3,
    bottom: 3,
  });
});

test('images over 1 MP are searched on a reduced copy and an image without ink is kept whole', () => {
  assert.deepEqual(cropBox(page(30, 20), 255), { left: 0, top: 0, right: 30, bottom: 20 });
  // 1.2 MP is reduced by 2: the ink becomes x 200..219, y 150..159 there, in blocks
  // x 200..219, y 148..159. That 20×12 box gets a margin of 3, then everything doubles.
  const large = paint(page(1200, 1000), 400, 300, 440, 320, 0);
  assert.deepEqual(cropBox(large, 255), { left: 394, top: 290, right: 446, bottom: 326 });
  // Exactly 1 MP is searched at full size: blocks x 400..439, y 300..319, margin 4.
  const exact = paint(page(1000, 1000), 400, 300, 440, 320, 0);
  assert.deepEqual(cropBox(exact, 255), { left: 396, top: 296, right: 444, bottom: 324 });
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
  // 0.5 rounds to 0, which the one pixel minimum lifts.
  assert.deepEqual(screen2texTargetSize(8192, 4), [1600, 1]);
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

  // Gray 100 scales to 100 / 127.5 − 1 in single precision.
  const gray = screen2texInput(paint(page(64, 64, 100), 20, 20, 40, 40, 0));
  assert.equal(gray.data[0], Math.fround(100 / 127.5 - 1));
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

  const flat = await sharp({
    create: { width: 30, height: 30, channels: 3, background: '#f0f0f0' },
  })
    .png()
    .toBuffer();
  await assert.rejects(decodeScreen2texImage(flat), /没有可辨认的公式/);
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
  assert.equal(
    text('\\begin{array}', '{', 'c', '}', 'a', '\\end{array}'),
    String.raw`\begin{array}{c}a\end{array}`,
  );
  assert.equal(text('a', '<sp>', '<sp>', 'b'), 'a  b');
});

test('byte tokens are decoded together as UTF-8 and special tokens add nothing', () => {
  const text = (...tokens: string[]) => tokenizer.decode(ids(...tokens));
  assert.equal(text('\\text', '{', '<0xC3>', '<0xA9>', '}'), String.raw`\text{é}`);
  assert.equal(text('<0xE4>', '<0xB8>', '<0xAD>', '<0xE6>', '<0x96>', '<0x87>'), '中文');
  assert.equal(text('\\alpha', '<0xC3>', '<0xA9>', 'x'), String.raw`\alphaéx`);
  assert.equal(text('a', '<0xC3>', 'b'), 'a�b', 'an incomplete character is replaced');
  assert.equal(text('<bos>', 'a', '<pad>', '<unk>', 'b', '<eos>'), 'ab');
  assert.equal(text('\\alpha', '<pad>', 'x'), String.raw`\alpha x`);
  assert.equal(text('\\alpha', 'Ḍ'), String.raw`\alphaḌ`, 'only ASCII letters extend a name');
  assert.equal(text(), '');
  assert.throws(() => tokenizer.decode([VOCABULARY.length]), RangeError);
  assert.throws(() => tokenizer.decode([-1]), RangeError);
  assert.throws(() => tokenizer.decode([1.5]), RangeError);
});

test('spacing commands are recognized for the loop guard, and a bad vocabulary is refused', () => {
  for (const token of ['\\,', '\\ ', '\\quad', '~']) {
    assert.equal(tokenizer.isSpacing(ids(token)[0]), true, token);
  }
  for (const token of ['<sp>', 'a', '\\frac', '\\\\', '<pad>']) {
    assert.equal(tokenizer.isSpacing(ids(token)[0]), false, token);
  }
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

const isSpacing = (token: number) => token === 4;
const repeat = (unit: number[], times: number) => Array.from({ length: times }, () => unit).flat();
const distinct = (length: number, first = 100) =>
  Array.from({ length }, (_, index) => first + index);

test('the loop guard looks once the output has 128 tokens, then every 32', () => {
  for (const length of [1, 32, 96, 127, 129, 159, 161]) assert.equal(loopGuardDue(length), false);
  for (const length of [128, 160, 192, 256, 1024]) assert.equal(loopGuardDue(length), true);
});

test('a loop is a unit of at most 32 tokens repeated at least 4 times over at least 256 tokens', () => {
  assert.equal(isLooping(repeat([7], 255), isSpacing), false);
  assert.equal(isLooping(repeat([7], 256), isSpacing), true);
  assert.equal(isLooping([...distinct(50), ...repeat([7], 256)], isSpacing), true);
  assert.equal(isLooping(repeat([7, 8, 9], 85), isSpacing), false, '255 tokens');
  assert.equal(isLooping(repeat([7, 8, 9], 86), isSpacing), true, '258 tokens');
  // The repetition may be caught in the middle of a unit.
  assert.equal(isLooping([...repeat([7, 8, 9], 86), 7, 8], isSpacing), true);
  assert.equal(isLooping(repeat(distinct(32), 7), isSpacing), false, '224 tokens');
  assert.equal(isLooping(repeat(distinct(32), 8), isSpacing), true, '256 tokens');
  assert.equal(isLooping(repeat(distinct(33), 12), isSpacing), false, 'the unit is too long');
  assert.equal(isLooping(distinct(600), isSpacing), false);
  // A formula can repeat a short row many times without looping for 256 tokens.
  assert.equal(isLooping([...distinct(200), ...repeat([7, 8, 9, 10], 30)], isSpacing), false);
  // A loop that was left is not one any more.
  assert.equal(isLooping([...repeat([7], 300), ...distinct(8)], isSpacing), false);
});

test('16 spacing commands in a row at the end are a loop', () => {
  assert.equal(isLooping([...distinct(120), ...repeat([4], 15)], isSpacing), false);
  assert.equal(isLooping([...distinct(120), ...repeat([4], 16)], isSpacing), true);
  assert.equal(isLooping([...distinct(120), ...repeat([4], 16), 9], isSpacing), false);
  assert.equal(isLooping([], isSpacing), false);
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
      assert.ok(past.length + fed.length <= maxLength, 'no position past the last one');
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
const never = (token: number) => token === -1;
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
    const decoded = await decodeScreen2tex(session, cross(), shape(40), {
      maxTokens: 1023,
      isSpacing: never,
    });
    assert.deepEqual(decoded.tokens, target, name);
    assert.equal(decoded.stop, 'eos', name);
    assert.equal(decoded.decoderRuns, expectedRuns, name);
    assert.equal(runs.length, expectedRuns, name);
    assert.deepEqual(runs[0], [BOS], 'the first run has no proposals to check');
    assert.ok(runs.slice(1).every((fed) => fed.length === 3));
    // Every output token and the final <eos> has a probability: e^8 / (e^8 + 39).
    const probability = Math.exp(8) / (Math.exp(8) + 39);
    assert.equal(decoded.scored, target.length + 1, name);
    assert.ok(Math.abs(decoded.lowestProbability - probability) < 1e-6);
    assert.ok(Math.abs(decoded.logProbability - 11 * Math.log(probability)) < 1e-5);
  }
});

test('right proposals are accepted up to the end of the output', async () => {
  for (const length of [1, 2, 3, 4, 9]) {
    const target = Array.from({ length }, (_, index) => 5 + index);
    const { session } = fakeDecoder(target, RIGHT, 40);
    const decoded = await decodeScreen2tex(session, cross(), shape(40), {
      maxTokens: 1023,
      isSpacing: never,
    });
    assert.deepEqual(decoded.tokens, target);
    assert.equal(decoded.stop, 'eos');
    assert.equal(decoded.decoderRuns, 1 + Math.ceil(length / 3));
  }
  const empty = await decodeScreen2tex(fakeDecoder([], RIGHT, 40).session, cross(), shape(40), {
    maxTokens: 1023,
    isSpacing: never,
  });
  assert.deepEqual(empty.tokens, []);
  assert.equal(empty.stop, 'eos');
  assert.equal(empty.scored, 1);
});

test('plain greedy decoding feeds one token per run', async () => {
  const target = Array.from({ length: 10 }, (_, index) => 5 + index);
  const { session, runs } = fakeDecoder(target, RIGHT, 40);
  const decoded = await decodeScreen2tex(session, cross(), shape(40), {
    maxTokens: 1023,
    isSpacing: never,
    useProposals: false,
  });
  assert.deepEqual(decoded.tokens, target);
  assert.equal(decoded.decoderRuns, 11);
  assert.ok(runs.every((fed) => fed.length === 1));
});

test('decoding stops exactly at the token limit and never feeds past the last position', async () => {
  const target = distinct(40, 5);
  for (const propose of [RIGHT, WRONG, FIRST_RIGHT]) {
    const limited = await decodeScreen2tex(
      fakeDecoder(target, propose, 60).session,
      cross(),
      shape(60),
      {
        maxTokens: 5,
        isSpacing: never,
      },
    );
    assert.deepEqual(limited.tokens, target.slice(0, 5));
    assert.equal(limited.stop, 'length');
    assert.equal(limited.scored, 5);
  }
  // Eight positions hold <bos> and seven tokens; the fake refuses anything beyond them.
  const { session, runs } = fakeDecoder(target, RIGHT, 60, 8);
  const full = await decodeScreen2tex(session, cross(), shape(60, 8), {
    maxTokens: 7,
    isSpacing: never,
  });
  assert.deepEqual(full.tokens, target.slice(0, 7));
  assert.equal(full.stop, 'length');
  assert.deepEqual(
    runs.map((fed) => fed.length),
    [1, 3, 3],
  );
  for (const maxTokens of [0, 8, 1.5, NaN]) {
    await assert.rejects(
      decodeScreen2tex(session, cross(), shape(60, 8), { maxTokens, isSpacing: never }),
      /maxTokens/,
    );
  }
});

test('the loop guard ends decoding at the check that finds the loop', async () => {
  // One token for ever: caught at 256 tokens, the first check where the repetition is long enough.
  for (const propose of [RIGHT, WRONG]) {
    const decoded = await decodeScreen2tex(
      fakeDecoder(repeat([9], 600), propose, 40).session,
      cross(),
      shape(40),
      { maxTokens: 1023, isSpacing: never },
    );
    assert.equal(decoded.stop, 'loop');
    assert.deepEqual(decoded.tokens, repeat([9], 256));
    assert.equal(decoded.scored, 256);
  }
  // Spacing from token 100 on: caught at the first check, at 128 tokens.
  const spaced = [...distinct(100, 100), ...repeat([4], 300)];
  const decoded = await decodeScreen2tex(
    fakeDecoder(spaced, RIGHT, 400).session,
    cross(),
    shape(400),
    {
      maxTokens: 1023,
      isSpacing,
    },
  );
  assert.equal(decoded.stop, 'loop');
  assert.deepEqual(decoded.tokens, spaced.slice(0, 128));
  // A long output without a loop is left alone.
  const long = distinct(300, 5);
  const whole = await decodeScreen2tex(fakeDecoder(long, RIGHT, 400).session, cross(), shape(400), {
    maxTokens: 1023,
    isSpacing,
  });
  assert.equal(whole.stop, 'eos');
  assert.deepEqual(whole.tokens, long);
});

test('decoding checks the timeout before each run and refuses malformed decoder output', async () => {
  const target = distinct(30, 5);
  const { session, runs } = fakeDecoder(target, WRONG, 60);
  let checks = 0;
  await assert.rejects(
    decodeScreen2tex(session, cross(), shape(60), {
      maxTokens: 1023,
      isSpacing: never,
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
      { maxTokens: 1023, isSpacing: never },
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

test('KaTeX accepts what the app can show inline, and formulas it accepts are left alone', () => {
  assert.equal(rendersInKatex(String.raw`x=\frac{-b\pm\sqrt{b^{2}-4ac}}{2a}`), true);
  assert.equal(rendersInKatex(String.raw`\begin{aligned}a&=b\\c&=d\end{aligned}`), true);
  assert.equal(rendersInKatex(String.raw`\mathrm{Poincar\'e}`), true);
  assert.equal(rendersInKatex(String.raw`\frac{a}{b`), false);
  assert.equal(rendersInKatex(String.raw`\left(x`), false);
  assert.equal(rendersInKatex(String.raw`\begin{split}a&=b\end{split}`), false);

  for (const latex of [
    String.raw`x=\frac{-b\pm\sqrt{b^{2}-4ac}}{2a}`,
    String.raw`\mathrm{Poincar\'e}`,
    String.raw`\left(\frac{a}{b}\right)`,
    '',
    '  ',
  ]) {
    assert.deepEqual(repairScreen2texLatex(latex), { latex, repairs: [] });
  }
  let checks = 0;
  repairScreen2texLatex('x', () => {
    checks++;
    return true;
  });
  assert.equal(checks, 1, 'a formula that renders is checked once and not touched');
});

test('repair: split becomes aligned', () => {
  assert.equal(
    replaceSplit(String.raw`\begin{split}a&=b\\c&=d\end{split}`),
    String.raw`\begin{aligned}a&=b\\c&=d\end{aligned}`,
  );
  assert.deepEqual(repairScreen2texLatex(String.raw`y=\begin{split}a&=b\\c&=d\end{split}`), {
    latex: String.raw`y=\begin{aligned}a&=b\\c&=d\end{aligned}`,
    repairs: ['split'],
  });
});

test('repair: unclosed braces are closed', () => {
  for (const [broken, repaired] of [
    [String.raw`\frac{a}{b`, String.raw`\frac{a}{b}`],
    [String.raw`x^{2^{n`, String.raw`x^{2^{n}}`],
    [String.raw`\sqrt{\frac{a}{b}`, String.raw`\sqrt{\frac{a}{b}}`],
    // The brace closes inside its environment, not after it.
    [
      String.raw`\begin{pmatrix}a&\frac{1}{2\end{pmatrix}`,
      String.raw`\begin{pmatrix}a&\frac{1}{2}\end{pmatrix}`,
    ],
    // An escaped brace is a symbol, not a group.
    [String.raw`\{a,b\}^{2`, String.raw`\{a,b\}^{2}`],
  ]) {
    assert.deepEqual(repairScreen2texLatex(broken), { latex: repaired, repairs: ['braces'] });
  }
});

test('repair: an unmatched \\left or \\right gets an invisible partner in the same group', () => {
  for (const [broken, repaired] of [
    [String.raw`\left(\frac{a}{b}`, String.raw`\left(\frac{a}{b}\right.`],
    [String.raw`a+b\right)`, String.raw`\left.a+b\right)`],
    [String.raw`\left\{a`, String.raw`\left\{a\right.`],
    [String.raw`x^{\left(a}+b`, String.raw`x^{\left(a\right.}+b`],
    [String.raw`x^{a\right)}+b`, String.raw`x^{\left.a\right)}+b`],
    [String.raw`\left(\left[a\right]`, String.raw`\left(\left[a\right]\right.`],
    // KaTeX needs both ends in one table cell.
    [
      String.raw`\begin{array}{cc}\left(a&b\right)\end{array}`,
      String.raw`\begin{array}{cc}\left(a\right.&\left.b\right)\end{array}`,
    ],
    [
      String.raw`\begin{cases}\left(a&b\end{cases}`,
      String.raw`\begin{cases}\left(a\right.&b\end{cases}`,
    ],
    // The partner goes in the same row, after the row's extra space if it has one.
    [
      String.raw`\begin{aligned}\left(a\\b\end{aligned}`,
      String.raw`\begin{aligned}\left(a\right.\\b\end{aligned}`,
    ],
    [
      String.raw`\begin{aligned}a\\b\right)\end{aligned}`,
      String.raw`\begin{aligned}a\\\left.b\right)\end{aligned}`,
    ],
    [
      String.raw`\begin{aligned}a\\[2pt]b\right)\end{aligned}`,
      String.raw`\begin{aligned}a\\[2pt]\left.b\right)\end{aligned}`,
    ],
  ]) {
    assert.deepEqual(repairScreen2texLatex(broken), { latex: repaired, repairs: ['delimiters'] });
  }
  // A pair that spans a whole table is already matched.
  const matched = String.raw`\left(\begin{array}{cc}a&b\\c&d\end{array}\right)`;
  assert.deepEqual(balanceGroups(matched), { latex: matched, delimiters: false, braces: false });
  // KaTeX renders a pair that spans two rows, so the repair never starts for it alone. When
  // something else is broken too, the pair is split into one per row, which LaTeX requires.
  const rows = String.raw`\begin{aligned}\left(a\\b\right)\end{aligned}`;
  assert.deepEqual(repairScreen2texLatex(rows), { latex: rows, repairs: [] });
  assert.deepEqual(
    repairScreen2texLatex(String.raw`\begin{aligned}\left(a\\b\right)^{2\end{aligned}`),
    {
      latex: String.raw`\begin{aligned}\left(a\right.\\\left.b\right)^{2}\end{aligned}`,
      repairs: ['delimiters', 'braces'],
    },
  );
});

test('repair: an output cut off in the middle is closed in nesting order', () => {
  assert.deepEqual(repairScreen2texLatex(String.raw`\left(\frac{a}{b`), {
    latex: String.raw`\left(\frac{a}{b}\right.`,
    repairs: ['delimiters', 'braces'],
  });
  assert.deepEqual(repairScreen2texLatex(String.raw`\sqrt{\left(x+\frac{1}{y`), {
    latex: String.raw`\sqrt{\left(x+\frac{1}{y}\right.}`,
    repairs: ['delimiters', 'braces'],
  });
  assert.deepEqual(repairScreen2texLatex(String.raw`\begin{split}\left(a&=b\end{split}`), {
    latex: String.raw`\begin{aligned}\left(a\right.&=b\end{aligned}`,
    repairs: ['split', 'delimiters'],
  });
});

test('repair: text-mode accents in math become math accents', () => {
  assert.equal(replaceTextAccents(String.raw`\'e`), String.raw`\acute e`);
  assert.equal(replaceTextAccents(String.raw`\"{o}+\^\alpha`), String.raw`\ddot{o}+\hat\alpha`);
  assert.equal(
    replaceTextAccents(String.raw`\v s\u{g}\.x\=a`),
    String.raw`\check s\breve{g}\dot x\bar a`,
  );
  assert.equal(replaceTextAccents('\\`a\\~n\\r a'), String.raw`\grave a\tilde n\mathring a`);
  assert.equal(replaceTextAccents(String.raw`x^{\'}`), String.raw`x^{\acute{}}`);
  assert.equal(
    replaceTextAccents(String.raw`\text{caf\'e}\'e\mbox{\"o}`),
    String.raw`\text{caf\'e}\acute e\mbox{\"o}`,
    'text arguments keep their accents',
  );
  assert.equal(
    replaceTextAccents(String.raw`\beta\vec{v}\,\bar{x}`),
    String.raw`\beta\vec{v}\,\bar{x}`,
  );

  // KaTeX has no \b; an accent with nothing to sit on is an error too.
  assert.deepEqual(repairScreen2texLatex(String.raw`\b{a}+1`), {
    latex: String.raw`\underline{a}+1`,
    repairs: ['accents'],
  });
  assert.deepEqual(repairScreen2texLatex(String.raw`x^{\'}`), {
    latex: String.raw`x^{\acute{}}`,
    repairs: ['accents'],
  });
  assert.deepEqual(repairScreen2texLatex(String.raw`\text{caf\'e}+\b{x`), {
    latex: String.raw`\text{caf\'e}+\underline{x}`,
    repairs: ['accents', 'braces'],
  });
});

test('repair: a formula no fix rescues is returned as the model wrote it', () => {
  for (const latex of [
    String.raw`\frac{a}{b}}`,
    String.raw`\notacommand{x`,
    String.raw`\begin{array}{c}a`,
    String.raw`\left(\notacommand`,
  ]) {
    assert.equal(rendersInKatex(latex), false);
    assert.deepEqual(repairScreen2texLatex(latex), { latex, repairs: [] });
  }
  const attempts: string[] = [];
  const result = repairScreen2texLatex(String.raw`\left(\frac{a}{b`, (latex) => {
    attempts.push(latex);
    return false;
  });
  assert.deepEqual(result, { latex: String.raw`\left(\frac{a}{b`, repairs: [] });
  assert.deepEqual(attempts, [String.raw`\left(\frac{a}{b`, String.raw`\left(\frac{a}{b}\right.`]);
});
