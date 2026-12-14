# Third-party notices

## Pix2Text MFR-1.5

Author: BreezeDeus / Pix2Text.
Model: https://huggingface.co/breezedeus/pix2text-mfr-1.5
Pinned revision: `1cef9f0bdcd6a4c63df7de1311fb0894593340cc`.
The model card declares the weights MIT licensed. Weights are downloaded separately
from the official repository and verified against SHA-256 hashes.
Pix2Text source: https://github.com/breezedeus/Pix2Text
License source: https://raw.githubusercontent.com/breezedeus/Pix2Text/main/LICENSE

MIT License

Copyright (c) 2022 BreezeDeus

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Native inference dependencies

ONNX Runtime is Copyright Microsoft Corporation, MIT licensed:
https://github.com/microsoft/onnxruntime

Sharp is Copyright Lovell Fuller and contributors, Apache-2.0 licensed:
https://github.com/lovell/sharp

The packaged dependencies retain their own license files, including libvips and
other transitive libraries. No PyTorch, Python runtime, or CUDA libraries are required
for the local CPU engine.

## TexTeller

Author: OleehyO and the TexTeller contributors.
Source: https://github.com/OleehyO/TexTeller
Model: https://huggingface.co/OleehyO/TexTeller (TexTeller 3.0)
ONNX files: https://huggingface.co/onnx-community/TexTeller3-ONNX, pinned revision
`ed90c6164810242882ca90863bb85697a76f4841` (int8 quantized export of the official weights).
Weights are downloaded separately and verified against SHA-256 hashes before use.

Copyright OleehyO and the TexTeller contributors.

Licensed under the Apache License, Version 2.0 (the "License"); you may not use
this file except in compliance with the License. You may obtain a copy of the
License at

    https://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed
under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
CONDITIONS OF ANY KIND, either express or implied. See the License for the
specific language governing permissions and limitations under the License.

The TexTeller image preprocessing (border trimming, resizing, normalization and
padding) and output style clean-up in `src/services/texteller-engine.ts` are a
TypeScript adaptation of `texteller/utils/image.py` and `texteller/utils/latex.py`.
Changes: rewritten for Node.js with sharp and ONNX Runtime; display delimiters are
removed and `split` is converted to `aligned` for inline use.

## screen2tex student (104M)

Author: Wei Zhuo (Nanyang Technological University).
Model: https://huggingface.co/wei2hu0/screen2tex-student-104m
Pinned revision: `3319cbf24023f005d076999c6cc39e9e6ab71a3a`.
Weights are downloaded separately and verified against SHA-256 hashes before use.

The model weights and the other files in that repository are licensed under the
Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International License
(CC BY-NC-SA 4.0). **They may not be used for commercial purposes.**

    https://creativecommons.org/licenses/by-nc-sa/4.0/
    https://creativecommons.org/licenses/by-nc-sa/4.0/legalcode

The license follows from the training data: CROHME (CC BY-NC-SA 3.0) and MathWriting
(CC BY-NC-SA 4.0) permit non-commercial use with share-alike terms, and HME100K is
released by TAL for non-commercial use.

The files are not bundled with OpenMathpix and are not modified. The preprocessing,
decoding, loop guard, detokenization and output repair in `src/services/screen2tex-*.ts`
are a TypeScript port of the model's Python runtime by the same author
(`s2t/student/preprocess.py`, `s2t/student/tokenizer.py`, `s2t/runtime/student_onnx.py`,
`s2t/runtime/guard.py` and `s2t/runtime/katex_repair.py`).

## Pillow

Source: https://github.com/python-pillow/Pillow (version 13.0.0)

`src/services/pillow-resample.ts` is a TypeScript port of the 8-bit grayscale paths of
`src/libImaging/Resample.c` (bilinear resizing), `src/libImaging/Reduce.c` and the
RGB to L conversion in `src/libImaging/Convert.c`, which the screen2tex model needs
reproduced exactly. Changes: rewritten for JavaScript typed arrays, single-channel
images only.

The Python Imaging Library (PIL) is

    Copyright © 1997-2011 by Secret Labs AB
    Copyright © 1995-2011 by Fredrik Lundh and contributors

Pillow is the friendly PIL fork. It is

    Copyright © 2010 by Jeffrey 'Alex' Clark and contributors

Like PIL, Pillow is licensed under the open source MIT-CMU License:

By obtaining, using, and/or copying this software and/or its associated
documentation, you agree that you have read, understood, and will comply
with the following terms and conditions:

Permission to use, copy, modify and distribute this software and its
documentation for any purpose and without fee is hereby granted,
provided that the above copyright notice appears in all copies, and that
both that copyright notice and this permission notice appear in supporting
documentation, and that the name of Secret Labs AB or the author not be
used in advertising or publicity pertaining to distribution of the software
without specific, written prior permission.

SECRET LABS AB AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS
SOFTWARE, INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS.
IN NO EVENT SHALL SECRET LABS AB OR THE AUTHOR BE LIABLE FOR ANY SPECIAL,
INDIRECT OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE
OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
PERFORMANCE OF THIS SOFTWARE.

## MathJax

Source: https://github.com/mathjax/MathJax-src (package `mathjax-full` 3.2.2)
Copyright (c) 2009-2022 The MathJax Consortium.

Licensed under the Apache License, Version 2.0 (the "License"); you may not use
this file except in compliance with the License. You may obtain a copy of the
License at

    https://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed
under the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR
CONDITIONS OF ANY KIND, either express or implied. See the License for the
specific language governing permissions and limitations under the License.

MathJax renders formulas to SVG for **Copy Image** and **Save Image**; it is bundled unmodified.
