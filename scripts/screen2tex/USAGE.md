These scripts check the app's screen2tex engine against the model's Python runtime and time
it. They run the built worker, `out/main/mfr-worker.js`, the same file the app starts for local
recognition, and talk to it over Node process messages. Nothing is downloaded.

The model is the 104M student, [`wei2hu0/screen2tex-student-104m`](https://huggingface.co/wei2hu0/screen2tex-student-104m/tree/3319cbf24023f005d076999c6cc39e9e6ab71a3a),
revision `3319cbf24023f005d076999c6cc39e9e6ab71a3a`, licensed CC BY-NC-SA 4.0.
Both scripts refuse a model folder whose four files differ from that revision:

```text
encoder.int8.onnx
decoder_mtp.int8.onnx
student_onnx.json
vocab.json
```

The kit's own `models/` folder is not such a folder: its `student_onnx.json` is another file
than the published one (the two ONNX files and `vocab.json` are the same). Give `--model-dir` a
download of the pinned revision.

The kit is the folder `latency_kit_v2`, made for this model: `images/` and `items.jsonl`, one
JSON object per line with `id`, `file` (the image, relative to the kit), `group` (`screens` or
`photos`), `domain` (`typeset` or `handwritten`), `bucket` (the length class: `<=20`, `21-60`,
`61-150` or `>150` tokens) and `reference_output`, the Python runtime's final output, after the
KaTeX check and repair. Version 2 has 391 images: 240 typeset and 121 handwritten PNG screenshots, and 30 JPEG
photos of handwriting, 12 megapixels each. The scripts only read the kit. `latency_kit_v1`
has the same layout, but its reference outputs belong to the smaller student
(`wei2hu0/screen2tex-student`), which the scripts no longer accept.

```bash
npm ci
npm run build
node scripts/screen2tex/parity.cjs  --kit /path/to/latency_kit_v2 --model-dir /path/to/model
node scripts/screen2tex/latency.cjs --kit /path/to/latency_kit_v2 --model-dir /path/to/model
```

## Parity

`parity.cjs` sends every image through the worker and compares the final LaTeX, after the
KaTeX check and repair, with `reference_output`, character for character. It prints the
matches for the PNG screenshots, for the JPEG photos and in total, then every mismatch with
both strings, the position of the first difference, the token count and why decoding stopped.
Strings are shown as JSON so that spaces and backslashes are unambiguous. `--output FILE` also
writes the comparison as JSON. The exit code is 0 only when every output matches.

The worker is asked for incomplete outputs too (`allowIncomplete`): where the app shows an
error for an output cut off by the loop guard or the 1,023-token limit, the comparison gets
the string the Python runtime returns.

The kit's runtime repairs an output that KaTeX rejects, and so does the engine; a run of
`run_latency.py --no-repair` returns the string before the repair. `--before-repair` compares
that string instead. A report records its setting (`settings.repair`), which then decides.

`--reference FILE` compares with the outputs of another run of the Python runtime instead of
`reference_output`. The file is a report of the kit's `run_latency.py`, which holds every
output, or a JSON object of `id: output` pairs. To compare the worker with the Python runtime
on the same machine:

```bash
python -X utf8 /path/to/latency_kit_v2/run_latency.py --label here --out /somewhere/report_here.json
node scripts/screen2tex/parity.cjs --kit /path/to/latency_kit_v2 --model-dir /path/to/model \
  --reference /somewhere/report_here.json
```

The Python runtime needs the packages of the kit's `requirements.txt`. Without `--out` it
writes its report into the kit folder. `-X utf8` is needed on Windows, where the kit would
otherwise read `vocab.json` in the system code page and stop.

## Latency

`latency.cjs` follows the protocol of the kit's `run_latency.py`. It reads every image into
memory, loads the model with a first call on the first image, makes 20 warm-up calls over the
first 20 images and then times three passes over all images, one call at a time. It prints
p50, p95 and p99 for typeset screenshots, handwritten screenshots and photos, and the CPU
model, cores, RAM and operating system.

- The timed span is the engine's own `elapsedMs`: from the image bytes in memory to the final
  LaTeX string, covering image decoding, preprocessing, the encoder, decoding, detokenization
  and the KaTeX check and repair. A second table adds base64 and the messages to and from the
  worker process, which is what the app waits for.
- Percentiles are taken over all timed calls of a group (three per image) with linear
  interpolation between the two nearest values, numpy's default and the kit's.
- The kit's target is a p95 of at most 1.5 s over all calls and in each domain (the photos
  count as handwritten there). The script says whether the run meets it.
- ONNX Runtime uses the CPU with four intra-op threads, as in the app and in the kit. On a
  laptop, plug it in, close other programs and note the power mode: all three change the
  numbers.

`--warmup`, `--passes` and `--limit` change the protocol for a quick look; `--output FILE`
writes every timing as JSON, with the summaries by domain and by length class as well.

## Tests

`npm test` covers the engine's steps without the model. With the model folder, the
integration test also runs the real model on the synthetic fixtures in `tests/fixtures/mfr`:

```bash
OPENMATHPIX_SCREEN2TEX_MODEL_DIR=/path/to/model npm test
```

`pillow-fixtures.py` regenerates `tests/fixtures/screen2tex/pillow.json`, Pillow's own results
for the resize, reduce and grayscale code in `src/services/pillow-resample.ts`. It needs Pillow
13.0.0, the version the kit pins, and numpy. Pillow 12 changed the order of the two resize
passes, so an older Pillow gives other pixels.

```bash
python scripts/screen2tex/pillow-fixtures.py
npx prettier --write tests/fixtures/screen2tex/pillow.json
```

## Results on 10 December 2026

The 104M student on `latency_kit_v2`, measured on a desktop with an Intel Core i9-12900K and
Windows 11, with Node 22.23.4, onnxruntime-node 1.31.1 and sharp 0.35.5.

| Compared with                                             | PNG screenshots | JPEG photos | Total      |
| --------------------------------------------------------- | --------------- | ----------- | ---------- |
| `reference_output` of the kit                             | 351 of 361      | 29 of 30    | 380 of 391 |
| the kit's Python runtime run on the same machine          | 361 of 361      | 30 of 30    | 391 of 391 |
| the kit's Python runtime on that machine, against the kit | 351 of 361      | 29 of 30    | 380 of 391 |

The worker and the Python runtime (onnxruntime 1.32.0, Pillow 13.0.0, numpy 2.4.6) agree on
every image when both run on the same machine, and they differ from the stored outputs on the
same 11 images with the same strings. The KaTeX repair changed two of the 391 outputs, in the
worker and in the Python runtime alike. So the stored outputs appear to depend on the machine
that made them, through the arithmetic of the quantized model, and not on the port. ONNX
Runtime documents one such dependence: its 8-bit kernels can saturate on x86 processors
without VNNI. This has not been confirmed on the machine that made the stored outputs: running
`parity.cjs` there, or `--reference` on any other machine, would show it.

The smaller student gave the same picture on `latency_kit_v1`, which has the same 391 images
(9 December 2026: 379 of 391 against the kit, 391 of 391 against the Python runtime on the
same machine). There, the tensors given to the encoder were bit-identical for all 391 images,
JPEG photos included, and in each differing image the first token that differs was a choice
between the model's two most probable tokens, 0.001 to 0.13 apart in probability.

`latency.cjs` on the same kit and machine, three passes (1,173 timed calls), in milliseconds:

| Group                   | Images | p50 | p95 | p99 | Slowest |
| ----------------------- | ------ | --- | --- | --- | ------- |
| Typeset screenshots     | 240    | 181 | 608 | 848 | 6,666   |
| Handwritten screenshots | 121    | 121 | 147 | 166 | 189     |
| Photos                  | 30     | 204 | 236 | 243 | 251     |
| All                     | 391    | 138 | 542 | 750 | 6,666   |

The kit's target is met: the worst p95 is 608 ms against 1,500 ms. The model loaded in 0.56 s
and the worker process peaked at 747 MiB. The slowest image, `dev_typeset_v1_02798`, decodes up
to the token limit. The kit's own report of the Python runtime on this machine gives a p50 of
142 ms and a p95 of 508 ms over all calls.

The 30 photos decode to the same pixels in sharp 0.35.5 and in Pillow 13.0.0 from PyPI, which
uses libjpeg-turbo. A Pillow linked against IJG libjpeg 9, as Anaconda's is, decodes JPEG
files with subsampled colour slightly differently (with Pillow 11.1.0: one grey level on up
to 1.4% of the pixels).
