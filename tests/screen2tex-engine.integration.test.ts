import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createScreen2texEngine } from '../src/services/screen2tex-engine';

const MODEL = process.env.OPENMATHPIX_SCREEN2TEX_MODEL_DIR;
const fixture = (name: string) => readFile(`tests/fixtures/mfr/${name}`);

// Downloads are explicit; normal unit tests never fetch large model files.
test(
  'real screen2tex reads fractions, matrices, cases and subscripts in reference fixtures',
  { skip: !MODEL },
  async () => {
    const engine = await createScreen2texEngine(MODEL!);
    const cases = [
      ['simple', 'x=1'],
      ['dark-background', 'x=1'],
      ['low-resolution', String.raw`x=\frac{-b\pm\sqrt{b^{2}-4ac}}{2a}`],
      ['nested-fraction', String.raw`\frac{1}{1+\frac{1}{x}}`],
      ['matrix', String.raw`A=\begin{pmatrix}a&b\\c&d\end{pmatrix}`],
      ['piecewise', String.raw`f(x)=\begin{cases}x^{2},&x\geq0\\-x,&x<0\end{cases}`],
      ['subscripts', String.raw`a_{i,j}^{(k+1)}=\alpha a_{i,j}^{(k)}+(1-\alpha)b_{j}`],
    ];
    try {
      for (const [name, expected] of cases) {
        const result = await engine.recognize(await fixture(`${name}.png`));
        assert.equal(result.latex, expected, name);
        assert.equal(result.unrepairedLatex, expected, name);
        assert.deepEqual(result.repairs, [], name);
        assert.equal(result.stopReason, 'eos', name);
        // Multi-token decoding needs fewer decoder runs than it produces tokens.
        assert.ok(result.decoderRuns >= 1 && result.decoderRuns <= result.tokenCount, name);
        assert.ok(result.tokenCount > 0 && result.elapsedMs > 0, name);
        assert.ok(result.confidence > 0.5 && result.confidence <= 1, name);
        assert.ok(result.lowestTokenProbability > 0 && result.lowestTokenProbability <= 1, name);
        assert.ok(result.lowestTokenProbability <= result.confidence, name);
      }
    } finally {
      await engine.dispose();
    }
  },
);

test(
  'real screen2tex CPU inference rejects blank and unreadable images and recovers from errors',
  { skip: !MODEL },
  async () => {
    const engine = await createScreen2texEngine(MODEL!);
    const image = await fixture('simple.png');
    try {
      await assert.rejects(engine.recognize(image, { maxTokens: 1 }), /超过 1 个 token/);
      await assert.rejects(engine.recognize(image, { timeoutMs: 0.001 }), /超时/);
      for (const maxTokens of [0, 1024, NaN, 1.1])
        await assert.rejects(engine.recognize(image, { maxTokens }), /maxTokens/);
      for (const timeoutMs of [0, 300001, NaN])
        await assert.rejects(engine.recognize(image, { timeoutMs }), /timeoutMs/);
      await assert.rejects(engine.recognize(await fixture('blank.png')), /没有可辨认/);
      await assert.rejects(engine.recognize(await fixture('invalid-image.bin')), /无法读取截图/);

      const pending = engine.recognize(image);
      await assert.rejects(engine.recognize(image), /正在识别另一张/);
      const disposing = engine.dispose();
      const result = await pending;
      assert.equal(result.latex, 'x=1');
      await disposing;
      await assert.rejects(engine.recognize(image), /已关闭/);
    } finally {
      await engine.dispose();
    }
  },
);

test(
  'real screen2tex returns what the Python runtime returns when the caller asks for it',
  { skip: !MODEL },
  async () => {
    const engine = await createScreen2texEngine(MODEL!);
    try {
      // The output is cut at the token limit and the repair closes what that left open.
      const short = await engine.recognize(await fixture('quadratic.png'), {
        allowIncomplete: true,
        maxTokens: 25,
      });
      assert.equal(short.stopReason, 'length');
      assert.equal(short.tokenCount, 25);
      assert.equal(short.unrepairedLatex, String.raw`x={\frac{-b\pm{\sqrt{b^{2}-4ac}}}{2`);
      assert.equal(short.latex, String.raw`x={\frac{-b\pm{\sqrt{b^{2}-4ac}}}{2}}`);
      assert.deepEqual(short.repairs, ['close_open']);

      // When no repair step makes the output render, it comes back as the model wrote it.
      const shorter = await engine.recognize(await fixture('quadratic.png'), {
        allowIncomplete: true,
        maxTokens: 5,
      });
      assert.equal(shorter.unrepairedLatex, String.raw`x={\frac{`);
      assert.equal(shorter.latex, shorter.unrepairedLatex);
      assert.deepEqual(shorter.repairs, []);

      // A blank image is decoded like any other; the model writes something for it.
      const blank = await engine.recognize(await fixture('blank.png'), { allowIncomplete: true });
      assert.equal(typeof blank.unrepairedLatex, 'string');
      assert.equal(blank.tokenCount > 0, blank.unrepairedLatex.length > 0);

      // The same engine still reads the next formula.
      const next = await engine.recognize(await fixture('simple.png'));
      assert.equal(next.latex, 'x=1');
    } finally {
      await engine.dispose();
    }
  },
);

test('a folder without the model is reported as an unusable model', async () => {
  await assert.rejects(createScreen2texEngine('tests/fixtures/mfr'), /screen2tex 模型文件不兼容/);
});
