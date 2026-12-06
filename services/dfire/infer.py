"""Infer visible photo signals from the recommended merged image checkpoint.

This model detects visual cues only. It does not identify waste or prove a fire's cause.
"""

import io
import json
import os
import sys

import numpy as np
import onnxruntime as ort
from PIL import Image

Image.MAX_IMAGE_PIXELS = 20_000_000


def prepare(raw):
    with Image.open(io.BytesIO(raw)) as source:
        image = source.convert("RGB")
    width, height = image.size
    if min(width, height) < 32:
        raise ValueError("image is too small")
    scale = 256 / min(width, height)
    image = image.resize((int(width * scale), int(height * scale)), Image.Resampling.BILINEAR)
    left = (image.width - 224) // 2
    top = (image.height - 224) // 2
    image = image.crop((left, top, left + 224, top + 224))
    values = np.asarray(image, dtype=np.float32) / 255.0
    values = (values - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / np.array(
        [0.229, 0.224, 0.225], dtype=np.float32
    )
    return np.transpose(values, (2, 0, 1))[None, ...]


def main():
    raw = sys.stdin.buffer.read(5 * 1024 * 1024 + 1)
    if not raw or len(raw) > 5 * 1024 * 1024:
        raise ValueError("image must be 1 byte to 5 MB")
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    model_path = os.environ.get("DFIRE_MODEL_PATH", "/app/image_merged.onnx")
    session = ort.InferenceSession(model_path, options, providers=["CPUExecutionProvider"])
    logits = session.run(None, {"image": prepare(raw)})[0][0]
    probabilities = 1 / (1 + np.exp(-np.asarray(logits, dtype=np.float64)))
    print(json.dumps({
        "smoke_probability": round(float(probabilities[0]), 4),
        "fire_probability": round(float(probabilities[1]), 4),
        "waste_pile_probability": round(float(probabilities[2]), 4),
        "model": "image-merged-v1-partial",
        "scope": "visible_smoke_fire_waste_pile_only",
    }))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"D-Fire inference error: {exc}", file=sys.stderr)
        sys.exit(1)
