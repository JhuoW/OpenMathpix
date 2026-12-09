"""Write Pillow's own results for tests/pillow-resample.test.ts.

The TypeScript port in src/services/pillow-resample.ts must reproduce Pillow bit for bit.
Run with Pillow 13.0.0, the version the screen2tex reference runtime pins (Pillow 12 changed
the order of the two resize passes), then format the file:

    python scripts/screen2tex/pillow-fixtures.py
    npx prettier --write tests/fixtures/screen2tex/pillow.json
"""

import base64
import json
from pathlib import Path

import numpy as np
import PIL
from PIL import Image

OUTPUT = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "screen2tex" / "pillow.json"
rng = np.random.default_rng(20261208)


def encode(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


def picture(width: int, height: int, kind: str) -> np.ndarray:
    if kind == "noise":
        return rng.integers(0, 256, (height, width), dtype=np.uint8)
    # Dark strokes on a light page, like a formula screenshot.
    page = np.full((height, width), 250, np.uint8)
    for _ in range(max(2, width * height // 150)):
        x = int(rng.integers(0, width))
        y = int(rng.integers(0, height))
        page[y : y + int(rng.integers(1, 4)), x : x + int(rng.integers(1, 6))] = int(
            rng.integers(0, 90)
        )
    return page


cases = []
for width, height, out_width, out_height, kind in [
    (17, 11, 40, 23, "noise"),  # enlarge both ways
    (40, 23, 17, 11, "noise"),  # shrink both ways
    (31, 9, 31, 27, "strokes"),  # vertical pass only
    (31, 9, 64, 9, "strokes"),  # horizontal pass only
    (64, 48, 7, 5, "noise"),  # a shrink wide enough to widen the filter
    (5, 3, 15, 9, "noise"),  # the 3x upscale limit
    (1, 1, 4, 3, "noise"),
    (20, 20, 20, 20, "strokes"),  # unchanged: a copy
    (97, 13, 1, 1, "noise"),
    (60, 25, 113, 47, "strokes"),
    # The height shrinks by more than twice what the width does: the vertical pass comes first.
    (48, 120, 40, 16, "noise"),
    (50, 64, 80, 20, "strokes"),
    (33, 70, 33, 9, "noise"),
    (60, 40, 50, 20, "noise"),  # exactly twice: the horizontal pass still comes first
]:
    source = picture(width, height, kind)
    resized = Image.fromarray(source).resize((out_width, out_height), Image.Resampling.BILINEAR)
    cases.append(
        {
            "op": "resize",
            "width": width,
            "height": height,
            "outWidth": out_width,
            "outHeight": out_height,
            "input": encode(source.tobytes()),
            "output": encode(resized.tobytes()),
        }
    )
for width, height, factor in [(23, 17, 2), (23, 17, 3), (24, 16, 4), (26, 11, 5), (40, 30, 7), (5, 3, 7)]:
    source = picture(width, height, "noise")
    reduced = Image.fromarray(source).reduce(factor)
    cases.append(
        {
            "op": "reduce",
            "width": width,
            "height": height,
            "factor": factor,
            "outWidth": reduced.size[0],
            "outHeight": reduced.size[1],
            "input": encode(source.tobytes()),
            "output": encode(reduced.tobytes()),
        }
    )
rgb = rng.integers(0, 256, (16, 24, 3), dtype=np.uint8)
cases.append(
    {
        "op": "gray",
        "width": 24,
        "height": 16,
        "input": encode(rgb.tobytes()),
        "output": encode(Image.fromarray(rgb).convert("L").tobytes()),
    }
)
values = [0.5, 1.5, 2.5, 3.5, 12.5, 62.5, 311.5, 312.5, 0.49999999999999994, 2.5000000000000004]
values += [float(v) for v in rng.integers(1, 4000, 12) * 0.125]
OUTPUT.parent.mkdir(parents=True, exist_ok=True)
OUTPUT.write_text(
    json.dumps(
        {"pillow": PIL.__version__, "cases": cases, "round": [[v, round(v)] for v in values]}
    )
    + "\n",
    encoding="utf-8",
)
print(f"{len(cases)} cases from Pillow {PIL.__version__} -> {OUTPUT}")
