"""Score pre-case Sentinel scene pairs using a site-held-out checkpoint.

python3 -m training.predict_satellite --model runs/satellite --export satellite-labels.jsonl \
  --fusion-run runs/radar --out satellite-predictions.jsonl
"""

import argparse
import hashlib
import json
import sys
from pathlib import Path

from . import multimodal, train_satellite


def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def select(report, export_rows, fusion_manifest, cases, export_digest):
    if report.get("export_sha256") != export_digest or report.get("model") != "sentinel-pair-cnn-v1":
        raise ValueError("satellite checkpoint does not match its reviewed export")
    by_id = {r["signal_id"]: r for r in export_rows}
    if len(by_id) != len(export_rows):
        raise ValueError("duplicate satellite signal_id")
    exposed = report.get("split", {}).get("train", []) + report.get("split", {}).get("val", [])
    if not report.get("split", {}).get("train") or not report.get("split", {}).get("val") or any(s not in by_id for s in exposed):
        raise ValueError("satellite training/validation splits cannot be verified")
    sites = {by_id[s]["site"] for s in exposed}
    fsplit = {c: p for p in ("train", "val", "test") for c in fusion_manifest["fusion_split"][p]}
    train_sites = {c["site"] for c in cases if fsplit.get(c["report_code"]) == "train"}
    if not sites <= train_sites:
        raise ValueError("satellite checkpoint exposed to fusion validation or test site")
    by_ref = {}
    for source in export_rows:
        ref = source.get("source_ref")
        if ref:
            if ref in by_ref:
                raise ValueError("duplicate satellite source_ref")
            by_ref[ref] = source
    selected = []
    for case in cases:
        part = fsplit.get(case["report_code"])
        if not part or case["site"] in sites:
            continue
        for ref, available_at in case.get("satellite_signal_times", {}).items():
            source = by_ref.get(ref)
            if not source or source["site"] != case["site"]:
                continue
            if source.get("quality") != "usable" or source.get("label_version") != "1":
                continue
            if (multimodal.moment(source["observed_at"]) > multimodal.moment(available_at)
                    or multimodal.moment(available_at) > multimodal.moment(case["case_opened_at"])):
                continue
            selected.append((case, source, ref, available_at,
                             "out_of_fold" if part == "train" else "held_out"))
    return sorted(sites), selected


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--model", required=True)
    ap.add_argument("--export", required=True)
    ap.add_argument("--fusion-run", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    try:
        model_dir, fusion_dir = Path(a.model), Path(a.fusion_run)
        report = json.loads((model_dir / "satellite_model.json").read_text(encoding="utf-8"))
        manifest = json.loads((fusion_dir / "manifest.json").read_text(encoding="utf-8"))
        sources = multimodal.load(a.export)
        cases = multimodal.load(fusion_dir / "features.jsonl")
        sites, selected = select(report, sources, manifest, cases, digest(a.export))
        weights = model_dir / "satellite_model.pt"
        model_digest = digest(weights)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"ยังสร้างคะแนนดาวเทียมไม่ได้: {exc}", file=sys.stderr)
        return 2
    if not selected:
        print("ไม่มีคู่ภาพดาวเทียมที่ผูกกับสัญญาณก่อนเปิดเคสและไม่รั่วพื้นที่ฝึก", file=sys.stderr)
        return 2
    try:
        import torch
        from torch import nn
    except ImportError:
        print("ต้องติดตั้ง torch, numpy และ rasterio บนเครื่อง inference", file=sys.stderr)
        return 2
    device = "cuda" if torch.cuda.is_available() else "cpu"
    net = nn.Sequential(nn.Conv2d(5, 24, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                        nn.Conv2d(24, 48, 3, padding=1), nn.ReLU(), nn.MaxPool2d(2),
                        nn.Conv2d(48, 64, 3, padding=1), nn.ReLU(), nn.AdaptiveAvgPool2d(1),
                        nn.Flatten(), nn.Linear(64, 1)).to(device)
    net.load_state_dict(torch.load(weights, map_location=device, weights_only=True))
    net.eval()
    scenes = {}
    output = []
    try:
        with torch.no_grad():
            for case, source, ref, available_at, prediction_type in selected:
                for scene_id in (source["before_id"], source["after_id"]):
                    if scene_id not in scenes:
                        scenes[scene_id] = train_satellite.fetch_scene(scene_id)
                x = train_satellite.chip(source, scenes)
                if x.shape != (5, 32, 32):
                    raise ValueError("satellite chip has unexpected shape")
                probability = torch.sigmoid(net(torch.from_numpy(x).unsqueeze(0).to(device)))[0, 0].item()
                output.append({"modality": "satellite", "report_code": case["report_code"],
                               "site": case["site"], "source_ref": ref, "input_time": available_at,
                               "prediction_type": prediction_type, "training_sites": sites,
                               "model_sha256": model_digest, "scores": {"visible_change": probability}})
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"สร้างคะแนนดาวเทียมไม่สำเร็จ: {exc}", file=sys.stderr)
        return 2
    path = Path(a.out)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        for row in output:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(f"บันทึกคะแนนดาวเทียม {len(output)} รายการ: {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
