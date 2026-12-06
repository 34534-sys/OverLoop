"""Validate and combine independently scored modalities for fusion training."""

import argparse
import json
import sys
from pathlib import Path

from . import multimodal


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--fusion-run", required=True)
    ap.add_argument("--text-export", required=True)
    ap.add_argument("--image", required=True)
    ap.add_argument("--text", required=True)
    ap.add_argument("--satellite", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    try:
        root = Path(a.fusion_run)
        manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
        cases = multimodal.load(root / "features.jsonl")
        texts = multimodal.load(a.text_export)
        predictions = []
        for modality, file in (("image", a.image), ("text", a.text), ("satellite", a.satellite)):
            part = multimodal.load(file)
            if any(p.get("modality") != modality for p in part):
                raise ValueError(f"wrong modality in {file}")
            predictions.extend(part)
        coverage = multimodal.augment(cases, manifest, predictions, texts)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"ยังรวมคะแนน multimodal ไม่ได้: {exc}", file=sys.stderr)
        return 2
    path = Path(a.out)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        for row in predictions:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(json.dumps({"predictions": len(predictions), "coverage": coverage, "out": str(path)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
