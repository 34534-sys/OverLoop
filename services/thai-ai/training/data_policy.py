"""Check provenance before mixing public, pseudo-labelled and synthetic samples.

Input is a JSONL inventory, one row per training example, not the media itself.
Required fields: id, modality, split, origin, label_source, source_url, license.
"""

import argparse
import json
import sys
from collections import Counter, defaultdict

ORIGINS = {"real", "synthetic"}
LABEL_SOURCES = {"human", "pseudo", "synthetic"}
SPLITS = {"train", "val", "test"}
MODALITIES = {"image", "text", "satellite", "fusion"}
OPEN_LICENSES = {"CC-BY-4.0", "CC0-1.0", "Apache-2.0", "MIT", "Copernicus-Sentinel"}
MAX_WEAK_FRACTION = 0.40


def validate(rows):
    counts = defaultdict(Counter)
    ids = set()
    for number, row in enumerate(rows, 1):
        for key in ("id", "modality", "split", "origin", "label_source", "source_url", "license"):
            if not row.get(key):
                raise ValueError(f"row {number}: missing {key}")
        if row["id"] in ids:
            raise ValueError(f"row {number}: duplicate id")
        ids.add(row["id"])
        if row["modality"] not in MODALITIES or row["split"] not in SPLITS:
            raise ValueError(f"row {number}: unknown modality or split")
        if row["origin"] not in ORIGINS or row["label_source"] not in LABEL_SOURCES:
            raise ValueError(f"row {number}: unknown provenance")
        if row["license"] not in OPEN_LICENSES:
            raise ValueError(f"row {number}: license not approved for this inventory")
        if row["origin"] == "synthetic" and row["label_source"] != "synthetic":
            raise ValueError(f"row {number}: synthetic sample needs synthetic label provenance")
        if row["origin"] == "real" and row["label_source"] == "synthetic":
            raise ValueError(f"row {number}: real sample cannot have a synthetic label")
        if row["split"] != "train" and (row["origin"] != "real" or row["label_source"] != "human"):
            raise ValueError(f"row {number}: validation/test require real human-labelled samples")
        if row["modality"] == "fusion" and row["label_source"] != "human":
            raise ValueError(f"row {number}: fusion outcome requires independent human review")
        if row["label_source"] == "pseudo":
            if not isinstance(row.get("confidence"), (int, float)) or isinstance(row["confidence"], bool) or not 0.95 <= row["confidence"] <= 1:
                raise ValueError(f"row {number}: pseudo-label confidence must be at least 0.95")
            if not row.get("teacher_sha256") or len(row["teacher_sha256"]) != 64:
                raise ValueError(f"row {number}: pseudo-label needs teacher checkpoint SHA-256")
            if not row.get("site") or not isinstance(row.get("teacher_training_sites"), list) or not row["teacher_training_sites"]:
                raise ValueError(f"row {number}: pseudo-label needs site and teacher training sites")
            if row["site"] in row["teacher_training_sites"]:
                raise ValueError(f"row {number}: pseudo-label teacher trained on target site")
        if row["split"] == "train":
            counts[row["modality"]]["train_total"] += 1
            key = "synthetic" if row["origin"] == "synthetic" else row["label_source"]
            counts[row["modality"]][key] += 1
            if key != "human":
                counts[row["modality"]]["weak_total"] += 1
        else:
            counts[row["modality"]][row["split"]] += 1
    for modality, count in counts.items():
        if count["weak_total"] > MAX_WEAK_FRACTION * count["train_total"]:
            raise ValueError(f"{modality}: pseudo plus synthetic exceeds 40% of training examples")
    return {mod: dict(count) for mod, count in counts.items()}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("inventory", help="JSONL provenance inventory")
    args = ap.parse_args(argv)
    try:
        with open(args.inventory, encoding="utf-8") as fh:
            rows = [json.loads(line) for line in fh if line.strip()]
        if not rows:
            raise ValueError("inventory is empty")
        result = validate(rows)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"data policy failed: {exc}", file=sys.stderr)
        return 2
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
