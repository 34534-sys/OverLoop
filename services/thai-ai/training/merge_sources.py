"""Merge licensed public photo datasets (or burn2scar satellite chips) into one manifest; missing labels stay null.

python3 -m training.merge_sources --source dfire=/data/D-Fire --source malawi_waste=/data/malawi \
  --source dumpsites_drone=/data/dumpsites --out merged/image
python3 -m training.merge_sources --modality satellite --source burn2scar=/data/burn2scar \
  --chips merged/satellite/chips --out merged/satellite

Every row keeps its source, licence and content hash. A missing label is null, never 0, so a
D-Fire photo says nothing about waste piles and a waste tile says nothing about smoke. Public
photos teach what things look like; they are not Over-Loop case outcomes.
"""

import argparse
import csv
import hashlib
import json
import random
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

from . import data_policy, multimodal, pretrain_dfire

CLASSES = multimodal.SCORES["image"]
SPLIT_RANK = {"train": 0, "val": 1, "test": 2}
HOLDOUT_FRACTION = 0.10


IMAGE_EXT = (".jpg", ".jpeg", ".png")
WASTE_MIN_FRACTION = 0.02


def dfire(root):
    """D-Fire YOLO labels: class 0 smoke, 1 fire; no label file means neither. Official test kept."""
    root = Path(root)
    for part in ("train", "test"):
        images, labels = pretrain_dfire.find_part(root, part)
        for p in sorted(images.iterdir()):
            if p.suffix.lower() not in IMAGE_EXT or not pretrain_dfire.approved(p.name):
                continue
            smoke, fire = pretrain_dfire.targets(labels / (p.stem + ".txt"))
            yield {"path": p, "rel": f"{part}/{p.name}", "labels": {"smoke": int(smoke), "fire": int(fire)},
                   "group": f"{part}:{pretrain_dfire.group(p.name)}", "split": "test" if part == "test" else None}


def malawi_waste(root):
    """Malawi tiles: waste pixels >= 2% is a waste pile, none is not, anything between has no label."""
    import numpy as np
    from PIL import Image

    root = Path(root)
    images = sorted((root / "images").glob("*.tif"))
    if not images:
        raise ValueError("malawi_waste: images/*.tif not found")
    for p in images:
        mask_path = root / "masks_bin" / p.name
        if not mask_path.is_file():
            raise ValueError(f"malawi_waste: mask missing for {p.name}")
        with Image.open(mask_path) as m:
            fraction = float((np.asarray(m) > 0).mean())
        label = 1 if fraction >= WASTE_MIN_FRACTION else 0 if fraction == 0 else None
        yield {"path": p, "rel": f"images/{p.name}", "labels": {"waste_pile": label},
               "group": p.name.split("_tile_")[0], "split": None}


def dumpsites_drone(root):
    """Waste Dumpsites drone COCO: a 'waste' box is a positive; unboxed images are not documented negatives."""
    root = Path(root)
    found = False
    for folder, split in (("train", "train"), ("valid", "val"), ("test", "test")):
        ann = root / folder / "annotations_coco.json"
        if not ann.is_file():
            continue
        found = True
        coco = json.loads(ann.read_text(encoding="utf-8"))
        waste = {c["id"] for c in coco.get("categories", []) if c.get("name") == "waste"}
        if not waste:
            raise ValueError(f"dumpsites_drone: {folder}/annotations_coco.json has no 'waste' category")
        boxed = {a["image_id"] for a in coco.get("annotations", []) if a.get("category_id") in waste}
        for img in coco.get("images", []):
            name = Path(img["file_name"]).name
            path = root / folder / img["file_name"]
            if not path.is_file():
                raise ValueError(f"dumpsites_drone: {folder}/{img['file_name']} is missing")
            batch = re.match(r"(DJI_\d+)", name)
            yield {"path": path, "rel": f"{folder}/{img['file_name']}",
                   "labels": {"waste_pile": 1 if img["id"] in boxed else None},
                   "group": f"{split}:{batch.group(1) if batch else Path(name).stem}", "split": split}
    if not found:
        raise ValueError("dumpsites_drone: no annotations_coco.json in train/, valid/ or test/")


SOURCES = {
    "dfire": {"adapter": dfire, "url": "https://github.com/gaiasd/DFireDataset",
              "version": "D-Fire zip, SHA-256 3824fb3ce32cfa8b538792dfd460603648d271072ac6ae34f1af0c713f60260c",
              "license": "CC0-1.0"},
    "malawi_waste": {"adapter": malawi_waste, "url": "https://zenodo.org/records/18301651",
                     "version": "zenodo 18301651", "license": "CC-BY-4.0"},
    "dumpsites_drone": {"adapter": dumpsites_drone,
                        "url": "https://huggingface.co/datasets/INS-IntelligentNetworkSolutions/Waste-Dumpsites-DroneImagery",
                        "version": "huggingface main", "license": "CC-BY-4.0"},
}


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def assign_splits(rows, seed):
    """Rows with split None go to train, except held-out groups for each split the source lacks."""
    official = {r["split"] for r in rows if r["split"]}
    needed = [s for s in ("val", "test") if s not in official]
    groups = sorted({r["group"] for r in rows if r["split"] is None})
    if not groups:
        return
    random.Random(seed).shuffle(groups)
    n = max(1, round(len(groups) * HOLDOUT_FRACTION)) if needed else 0
    if needed and len(groups) < n * len(needed) + 1:
        raise ValueError(f"too few groups to hold out {', '.join(needed)}")
    chosen = {}
    for i, split in enumerate(needed):
        for g in groups[i * n:(i + 1) * n]:
            chosen[g] = split
    for r in rows:
        if r["split"] is None:
            r["split"] = chosen.get(r["group"], "train")


def dedupe(rows):
    by_hash = defaultdict(list)
    for r in rows:
        by_hash[r["sha256"]].append(r)
    kept, dropped = [], []
    for copies in by_hash.values():
        copies.sort(key=lambda r: (-SPLIT_RANK[r["split"]], r["id"]))
        kept.append(copies[0])
        dropped += [{"id": c["id"], "reason": f"duplicate of {copies[0]['id']}"} for c in copies[1:]]
    kept.sort(key=lambda r: r["id"])
    return kept, dropped


def check_groups(rows):
    splits = defaultdict(set)
    for r in rows:
        splits[r["group"]].add(r["split"])
    bad = sorted(g for g, s in splits.items() if len(s) > 1)
    if bad:
        raise ValueError(f"group {bad[0]} is in more than one split")


def build(specs, sources=None, seed=42):
    sources = SOURCES if sources is None else sources
    rows, dropped = [], []
    for name, root in specs:
        if name not in sources:
            raise ValueError(f"unknown source {name}")
        src = sources[name]
        if src["license"] not in data_policy.OPEN_LICENSES:
            raise ValueError(f"{name}: license {src['license']} is not approved")
        part = []
        for item in src["adapter"](root):
            unknown = set(item["labels"]) - set(CLASSES)
            if unknown:
                raise ValueError(f"{name}: unknown class {sorted(unknown)[0]}")
            labels = {c: item["labels"].get(c) for c in CLASSES}
            rid = f"{name}:{item['rel']}"
            if all(v is None for v in labels.values()):
                dropped.append({"id": rid, "reason": "no documented label"})
                continue
            part.append({"id": rid, "modality": "image", "source": name, "source_url": src["url"],
                         "version": src["version"], "license": src["license"],
                         "path": str(Path(item["path"]).resolve()), "sha256": sha256(item["path"]),
                         "group": f"{name}:{item['group']}", "split": item["split"], "labels": labels,
                         "label_source": {c: "human" for c, v in labels.items() if v is not None}})
        assign_splits(part, seed)
        rows += part
    rows, dupes = dedupe(rows)
    check_groups(rows)
    return rows, dropped + dupes


SAT_CLASSES = multimodal.SCORES["satellite"]
BURN2SCAR = {"url": "https://doi.org/10.5281/zenodo.24397115", "version": "5.0", "license": "CC-BY-4.0",
             "imagery_license": "Copernicus-Sentinel"}


def pick_tiles(rows, max_tiles, seed):
    usable = [r for r in rows if r["window"] == "fresh" and r["scene_rule_pass"] == "True"]
    if len(usable) <= max_tiles:
        return usable
    rng = random.Random(seed)
    out = []
    for part in ("train", "val", "test"):
        group = sorted((r for r in usable if r["split"] == part), key=lambda r: r["tile_id"])
        k = max(1, round(max_tiles * len(group) / len(usable))) if group else 0
        out += rng.sample(group, min(k, len(group)))
    return out[:max_tiles]


def build_satellite(root, chips_dir, max_tiles=3000, seed=42, tile_chips=None, workers=8):
    from concurrent.futures import ThreadPoolExecutor

    import numpy as np

    from . import satellite_chips

    tile_chips = tile_chips or satellite_chips.tile_chips
    root, chips_dir = Path(root), Path(chips_dir)
    chips_dir.mkdir(parents=True, exist_ok=True)
    with open(root / "index.csv", encoding="utf-8") as fh:
        index = list(csv.DictReader(fh))
    tiles = pick_tiles(index, max_tiles, seed)

    def one(row):
        try:
            return row, tile_chips(row, root)
        except (OSError, ValueError) as exc:
            return row, ([], [{"id": f"burn2scar:{row['tile_id']}", "reason": f"read failed: {type(exc).__name__}"}])

    rows, dropped = [], []
    with ThreadPoolExecutor(workers) as pool:
        for row, (chips, lost) in pool.map(one, tiles):
            dropped += lost
            for c in chips:
                rid = f"burn2scar:{row['tile_id']}#{c['origin'][0]}-{c['origin'][1]}"
                if c["label"] is None and row["split"] != "train":
                    dropped.append({"id": rid, "reason": "no documented label"})
                    continue
                tmp = chips_dir / "tmp.npy"
                np.save(tmp, c["chip"].astype("float32"), allow_pickle=False)
                digest = sha256(tmp)
                path = chips_dir / f"{digest}.npy"
                tmp.replace(path)
                labels = {"visible_change": c["label"]}
                rows.append({"id": rid, "modality": "satellite", "source": "burn2scar", "source_url": BURN2SCAR["url"],
                             "version": BURN2SCAR["version"], "license": BURN2SCAR["license"],
                             "imagery_license": BURN2SCAR["imagery_license"], "path": str(path.resolve()),
                             "sha256": digest, "group": f"burn2scar:{row['group']}", "split": row["split"],
                             "labels": labels,
                             "label_source": {k: "human" for k, v in labels.items() if v is not None},
                             "before_id": c["before_id"], "after_id": c["after_id"],
                             "fire_date": row["fire_date"], "scene_time": row["scene_time"]})
    rows, dupes = dedupe(rows)
    check_groups(rows)
    return rows, dropped + dupes


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--source", action="append", required=True, help="name=/path/to/dataset")
    ap.add_argument("--out", required=True)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--modality", choices=("image", "satellite"), default="image")
    ap.add_argument("--chips", help="satellite only: folder for the chip .npy files")
    ap.add_argument("--max-tiles", type=int, default=3000, help="satellite only: burn2scar tiles to read")
    a = ap.parse_args(argv)
    try:
        specs = [tuple(s.split("=", 1)) for s in a.source]
        if any(len(s) != 2 for s in specs):
            raise ValueError("--source must look like name=/path")
        if a.modality == "satellite":
            if len(specs) != 1 or specs[0][0] != "burn2scar" or not a.chips:
                raise ValueError("satellite needs exactly --source burn2scar=PATH and --chips DIR")
            rows, dropped = build_satellite(specs[0][1], a.chips, max_tiles=a.max_tiles, seed=a.seed)
        else:
            rows, dropped = build(specs, seed=a.seed)
    except (OSError, ValueError, KeyError, json.JSONDecodeError) as exc:
        print(f"รวมข้อมูลไม่ได้: {exc}", file=sys.stderr)
        return 2
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    with (out / "manifest.jsonl").open("w", encoding="utf-8") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")
    with (out / "dropped.jsonl").open("w", encoding="utf-8") as fh:
        for d in dropped:
            fh.write(json.dumps(d, ensure_ascii=False) + "\n")
    counts = Counter((r["source"], r["split"]) for r in rows)
    print(json.dumps({"rows": len(rows), "dropped": dict(Counter(d["reason"].split(" of ")[0] for d in dropped)),
                      "by_source": {f"{s}/{p}": n for (s, p), n in sorted(counts.items())}}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
