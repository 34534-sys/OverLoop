"""Run all reviewed-data trainers and record exactly which artifacts were produced.

python3 -m training.train_all --reports reports.jsonl --photos photos/ \
  --text text-labels.jsonl --satellite satellite-labels.jsonl \
  --inventory provenance.jsonl --predictions cross-fitted.jsonl --out runs/full-v1

Predictions must come from site-excluding component checkpoints; the four
full-data component checkpoints created in this run cannot score their own
training sites without leakage. Without --predictions, only the structured
signal ranker is trained and the bundle says multimodal_fusion_trained=false.
"""

import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

from . import data_policy, dataset, multimodal, train_satellite, train_text


def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def artifact_files(root, component):
    paths = {
        "image": [root / "radar" / "image_model.pt", root / "radar" / "image_model.json"],
        "fusion": [root / "radar" / "fusion.txt", root / "radar" / "fusion_report.json"],
        "satellite": [root / "satellite" / "satellite_model.pt", root / "satellite" / "satellite_model.json"],
        "text": [root / "text" / "text_model.json"],
    }[component]
    if component == "text":
        model_dir = root / "text" / "text_model"
        if not model_dir.is_dir():
            raise ValueError("text checkpoint directory is missing")
        paths.extend(p for p in model_dir.rglob("*") if p.is_file())
        if not any(p.name.endswith((".safetensors", ".bin")) for p in paths):
            raise ValueError("text model weights are missing")
    for path in paths:
        if not path.is_file() or path.stat().st_size == 0 or path.is_symlink():
            raise ValueError(f"missing or empty model artifact: {path}")
    return sorted(paths)


def verify_evaluations(root, multimodal_required=False):
    reports = {
        "image": root / "radar" / "image_model.json",
        "text": root / "text" / "text_model.json",
        "satellite": root / "satellite" / "satellite_model.json",
        "fusion": root / "radar" / "fusion_report.json",
    }
    for name, path in reports.items():
        with open(path, encoding="utf-8") as fh:
            report = json.load(fh)
        if name == "fusion":
            if not report.get("fusion", {}).get("enough_data") or not report.get("rule_baseline", {}).get("enough_data"):
                raise ValueError("fusion and rule baseline need held-out evaluation")
            if multimodal_required:
                if not report.get("multimodal"):
                    raise ValueError("fusion report does not confirm multimodal training")
                coverage = report.get("modality_coverage") or {}
                if any(not coverage.get(part, {}).get(mod, {}).get(str(target),
                           coverage.get(part, {}).get(mod, {}).get(target, 0))
                       for part in ("train", "val", "test")
                       for mod in multimodal.SCORES for target in (0, 1)):
                    raise ValueError("fusion report lacks reviewed coverage for every modality and split")
        elif not report.get("test"):
            raise ValueError(f"{name} is missing held-out test metrics")


def run_step(name, command):
    print(f"[{name}] {' '.join(command)}", flush=True)
    result = subprocess.run(command, check=False)
    if result.returncode != 0:
        raise RuntimeError(f"{name} training stopped with exit code {result.returncode}")


def verify_inventory_coverage(root, inventory_rows, text_export, satellite_export, seed):
    """Make the provenance inventory cover the exact examples each trainer will use."""
    with open(root / "radar" / "manifest.json", encoding="utf-8") as fh:
        radar = json.load(fh)
    text_rows, _ = train_text.load_export(text_export)
    text_split = dataset.split(text_rows, seed=seed)
    satellite_rows, _ = train_satellite.load_export(satellite_export)
    satellite_split = train_satellite.split(satellite_rows, seed=seed)
    splits = {"image": (radar["split"], "report_code"),
              "fusion": (radar["fusion_split"], "report_code"),
              "text": (text_split, "report_code"),
              "satellite": (satellite_split, "signal_id")}
    expected = {(mod, str(row if isinstance(row, str) else row[key]), part)
                for mod, (parts, key) in splits.items()
                for part in ("train", "val", "test") for row in parts[part]}
    actual = {(r["modality"], str(r["id"]), r["split"]) for r in inventory_rows}
    if actual != expected:
        missing, extra = expected - actual, actual - expected
        raise ValueError(f"inventory does not match trainer splits: {len(missing)} missing, {len(extra)} extra")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--reports", required=True)
    ap.add_argument("--photos", required=True)
    ap.add_argument("--text", required=True)
    ap.add_argument("--satellite", required=True)
    ap.add_argument("--inventory", required=True, help="per-sample provenance; pseudo plus synthetic <=40% per modality")
    ap.add_argument("--predictions", help="out-of-fold and held-out image, text and satellite probabilities")
    ap.add_argument("--out", required=True)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args(argv)
    root = Path(a.out).resolve()
    if root.exists() and any(root.iterdir()):
        print("โฟลเดอร์ผลลัพธ์ต้องว่าง กรุณาใช้ชื่อรันใหม่", file=sys.stderr)
        return 2
    root.mkdir(parents=True, exist_ok=True)
    try:
        inventory_rows = multimodal.load(a.inventory)
        if not inventory_rows:
            raise ValueError("provenance inventory is empty")
        inventory_counts = data_policy.validate(inventory_rows)
        if a.predictions and not Path(a.predictions).is_file():
            raise ValueError("cross-fitted predictions file is missing")
    except (OSError, ValueError, KeyError) as exc:
        print(f"ยังเริ่มฝึกไม่ได้: {exc}", file=sys.stderr)
        return 2
    py = sys.executable
    fusion_command = [py, "-m", "training.train_fusion", "--run", str(root / "radar")]
    if a.predictions:
        fusion_command.extend(["--predictions", a.predictions, "--text-export", a.text])
    commands = [
        ("prepare", [py, "-m", "training.run", "--export", a.reports, "--out", str(root / "radar"), "--seed", str(a.seed)]),
        ("image", [py, "-m", "training.train_image", "--run", str(root / "radar"), "--photos", a.photos]),
        ("text", [py, "-m", "training.train_text", "--export", a.text, "--out", str(root / "text"), "--seed", str(a.seed)]),
        ("satellite", [py, "-m", "training.train_satellite", "--export", a.satellite, "--out", str(root / "satellite"), "--seed", str(a.seed)]),
        ("fusion", fusion_command),
    ]
    try:
        run_step(*commands[0])
        verify_inventory_coverage(root, inventory_rows, a.text, a.satellite, a.seed)
        for name, command in commands[1:]:
            run_step(name, command)
        components = {}
        for name in ("image", "text", "satellite", "fusion"):
            components[name] = {str(p.relative_to(root)): digest(p) for p in artifact_files(root, name)}
        verify_evaluations(root, multimodal_required=bool(a.predictions))
        source_paths = {"reports": a.reports, "text": a.text, "satellite": a.satellite,
                        "inventory": a.inventory}
        if a.predictions:
            source_paths["predictions"] = a.predictions
        manifest = {
            "schema": "overloop-component-bundle-v1",
            "components": components,
            "source_exports": {name: digest(Path(path)) for name, path in source_paths.items()},
            "seed": a.seed,
            "training_mix": inventory_counts,
            "max_pseudo_plus_synthetic_fraction": data_policy.MAX_WEAK_FRACTION,
            "multimodal_fusion_trained": bool(a.predictions),
            "automatic_alerts_enabled": False,
            "route_model_trained": False,
            "note": ("Multimodal fusion was evaluated on held-out, reviewed cases and remains in shadow mode."
                     if a.predictions else "The fusion ranker uses structured signals only; component outputs are not fused."),
        }
        tmp = root / "component_bundle.json.tmp"
        tmp.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, root / "component_bundle.json")
    except (RuntimeError, ValueError, OSError) as exc:
        print(f"ยังสร้างชุดโมเดลครบไม่ได้: {exc}", file=sys.stderr)
        return 2
    print(f"บันทึกทะเบียนไฟล์โมเดล: {root / 'component_bundle.json'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
