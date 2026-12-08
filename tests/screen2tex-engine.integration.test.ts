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
  'real screen2tex CPU inference rejects non-formulas and safely recovers from errors',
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
      // Code is not a formula: the output repeats itself until the loop guard stops it.
      const code = await fixture('code-snippet.png');
      await assert.rejects(engine.recognize(code), /没有可辨认/);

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
  'real screen2tex returns a cut-off output with its reason when the caller asks for it',
  { skip: !MODEL },
  async () => {
    const engine = await createScreen2texEngine(MODEL!);
    try {
      const looping = await engine.recognize(await fixture('code-snippet.png'), {
        allowIncomplete: true,
      });
      assert.equal(looping.stopReason, 'loop');
      assert.ok(looping.tokenCount >= 128 && looping.tokenCount % 32 === 0);
      assert.ok(looping.unrepairedLatex.length > 0);

      const short = await engine.recognize(await fixture('quadratic.png'), {
        allowIncomplete: true,
        maxTokens: 5,
      });
      assert.equal(short.stopReason, 'length');
      assert.equal(short.tokenCount, 5);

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
