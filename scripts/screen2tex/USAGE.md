These scripts check the app's screen2tex engine against the model's Python runtime and time
it. They run the built worker, `out/main/mfr-worker.js`, the same file the app starts for local
recognition, and talk to it over Node process messages. Nothing is downloaded.

The model is [`wei2hu0/screen2tex-student`](https://huggingface.co/wei2hu0/screen2tex-student/tree/7f2e73044ef2d8cc642a85ff9288bf97fd02454a),
revision `7f2e73044ef2d8cc642a85ff9288bf97fd02454a`, licensed CC BY-NC-SA 4.0 (non-commercial).
Both scripts refuse a model folder whose four files differ from that revision:

```text
encoder.int8.onnx
decoder_mtp.int8.onnx
student_onnx.json
vocab.json
```

The kit is the folder `latency_kit_v1`: `images/` and `items.jsonl`, one JSON object per line
with `reference_output`, the Python runtime's output before the KaTeX repair. The image of an
item is found from its `image`, `image_path`, `path`, `file`, `filename` or `name` key, or from
its `id`; a path that does not exist on this machine is looked up by file name under `images/`.
Name another key with `--image-key`.

```bash
npm ci
npm run build
node scripts/screen2tex/parity.cjs  --kit /path/to/latency_kit_v1 --model-dir /path/to/model
node scripts/screen2tex/latency.cjs --kit /path/to/latency_kit_v1 --model-dir /path/to/model
```

## Parity

`parity.cjs` sends every image through the worker and compares the LaTeX before the KaTeX
repair with `reference_output`, character for character. It prints the matches for the PNG
screenshots, for the JPEG photos and in total, then every mismatch with both strings, the
position of the first difference, the token count and why decoding stopped. Strings are shown
as JSON so that spaces and backslashes are unambiguous. `--output FILE` also writes the
comparison as JSON. The exit code is 0 only when every output matches.

The worker is asked for incomplete outputs too (`allowIncomplete`): where the app would show
an error for an output cut off by the loop guard or the 1,023-token limit, the comparison
gets the string the Python runtime returns.

## Latency

`latency.cjs` reads every image into memory, loads the model, makes 20 warm-up calls and then
times three passes over all images, one call at a time. It prints p50, p95 and p99 for typeset,
handwritten and photo images, and the CPU model, cores, RAM and operating system.

- The timed span is the engine's own `elapsedMs`: from the image bytes in memory to the final
  LaTeX string, covering image decoding, preprocessing, the encoder, decoding, detokenization
  and the KaTeX check and repair. A second table adds base64 and the messages to and from the
  worker process, which is what the app waits for.
- Percentiles are taken over all timed calls of a group (three per image) with linear
  interpolation between the two nearest values, numpy's default.
- JPEG images are the photos. Typeset and handwritten PNG images are told apart by an item key
  such as `category`, `kind`, `type` or `source`, or else by the image path. The script says
  which one it used and how many images each group has; check those counts. Use
  `--group-key KEY`, and `--typeset REGEX` and `--handwritten REGEX` for unusual values.
- ONNX Runtime uses the CPU with four intra-op threads, as in the app. On a laptop, plug it
  in, close other programs and note the power mode: all three change the numbers.

`--warmup`, `--passes` and `--limit` change the protocol for a quick look; `--output FILE`
writes every timing as JSON.

## Tests

`npm test` covers the engine's steps without the model. With the model folder, the
integration test also runs the real model on the synthetic fixtures in `tests/fixtures/mfr`:

```bash
OPENMATHPIX_SCREEN2TEX_MODEL_DIR=/path/to/model npm test
```

`pillow-fixtures.py` regenerates `tests/fixtures/screen2tex/pillow.json`, Pillow's own results
for the resize, reduce and grayscale code in `src/services/pillow-resample.ts`. It needs Pillow
11.1.0 and numpy:

```bash
python scripts/screen2tex/pillow-fixtures.py
npx prettier --write tests/fixtures/screen2tex/pillow.json
```

## Status on 9 December 2026

The resize, reduce and grayscale code reproduces Pillow 11.1.0 bit for bit. The other steps
were written from the model card, because the Python sources and the kit were not available
where the port was written; the places where the card leaves a detail open are marked
`UNVERIFIED` in `src/services/screen2tex-*.ts`. Neither script has been run on the kit yet, so
there is no parity result and no latency number to quote.

JPEG decoding depends on the JPEG library behind Pillow. On 96 generated JPEG files (4:4:4,
4:2:2 and 4:2:0, progressive, grayscale, odd sizes, EXIF rotation) sharp 0.35.5 decoded exactly
the pixels of Pillow 11.1.0 from PyPI, which uses libjpeg-turbo 3.1.0. A Pillow linked against
IJG libjpeg 9, as Anaconda's is, differed by one grey level on up to 1.4% of the pixels of the
files with subsampled colour. If only JPEG photos mismatch, check
`python -c "from PIL import features; print(features.version('libjpeg_turbo'))"` where the
reference outputs were made.
