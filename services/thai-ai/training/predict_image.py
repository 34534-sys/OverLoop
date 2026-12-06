"""Score consented report photos with a site-held-out image checkpoint.

python3 -m training.predict_image --model runs/radar --export reports.jsonl \
  --photos photos --fusion-run runs/radar --out image-predictions.jsonl
"""

import argparse
import hashlib
import json
import sys
from pathlib import Path

from . import multimodal, train_image


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def select(model_manifest, model_report, export_rows, fusion_manifest, fusion_rows, export_digest, photos):
    if model_manifest.get("export_sha256") != export_digest:
        raise ValueError("report export differs from the image checkpoint training export")
    if model_report.get("classes") != train_image.CLASSES:
        raise ValueError("image checkpoint classes differ from the fusion contract")
    by_code = {r["report_code"]: r for r in export_rows}
    if len(by_code) != len(export_rows):
        raise ValueError("duplicate report_code in export")
    split = model_manifest.get("split", {})
    exposed = split.get("train", []) + split.get("val", [])
    if not split.get("train") or not split.get("val") or len(set(exposed)) != len(exposed) or any(c not in by_code for c in exposed):
        raise ValueError("image checkpoint training and validation splits cannot be verified")
    trained_sites = {by_code[c]["site"] for c in exposed}
    fsplit = {c: p for p in ("train", "val", "test") for c in fusion_manifest["fusion_split"][p]}
    fusion_train_sites = {r["site"] for r in fusion_rows if fsplit.get(r["report_code"]) == "train"}
    if not trained_sites <= fusion_train_sites:
        raise ValueError("image checkpoint trained on a fusion validation or test site")
    selected = []
    for case in fusion_rows:
        code = case["report_code"]
        source = by_code.get(code)
        part = fsplit.get(code)
        if not source or not part or case["site"] != source["site"] or case["site"] in trained_sites:
            continue
        if (not source.get("training_consent") or source["created_at"] != case["report_created_at"]
                or multimodal.moment(source["created_at"]) > multimodal.moment(case["case_opened_at"])):
            continue
        items = source.get("photos") or []
        if not items:
            continue
        paths = []
        for item in items:
            n = item["n"]
            if not isinstance(n, int) or n < 1 or n > 3 or len(item.get("sha256", "")) != 64:
                raise ValueError("invalid photo provenance")
            path = photos / f"{code}_{n}.jpg"
            if not path.is_file() or sha256(path) != item["sha256"]:
                raise ValueError(f"photo missing or SHA-256 differs: {code}/{n}")
            paths.append(path)
        selected.append((case, paths, "out_of_fold" if part == "train" else "held_out"))
    return sorted(trained_sites), selected


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--model", required=True)
    ap.add_argument("--export", required=True)
    ap.add_argument("--photos", required=True)
    ap.add_argument("--fusion-run", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    try:
        model = Path(a.model)
        fusion = Path(a.fusion_run)
        model_manifest = json.loads((model / "manifest.json").read_text(encoding="utf-8"))
        model_report = json.loads((model / "image_model.json").read_text(encoding="utf-8"))
        fusion_manifest = json.loads((fusion / "manifest.json").read_text(encoding="utf-8"))
        export_rows = multimodal.load(a.export)
        fusion_rows = multimodal.load(fusion / "features.jsonl")
        trained_sites, selected = select(model_manifest, model_report, export_rows, fusion_manifest,
                                         fusion_rows, sha256(a.export), Path(a.photos))
        weights = model / "image_model.pt"
        digest = sha256(weights)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"ยังสร้างคะแนนภาพไม่ได้: {exc}", file=sys.stderr)
        return 2
    if not selected:
        print("ไม่มีภาพก่อนเปิดเคสจากพื้นที่ที่ checkpoint ไม่เคยฝึก", file=sys.stderr)
        return 2
    try:
        import torch
        from torch import nn
        from torchvision import models, transforms
        from torchvision.io import read_image
    except ImportError:
        print("ต้องติดตั้ง torch และ torchvision บนเครื่อง inference", file=sys.stderr)
        return 2
    device = "cuda" if torch.cuda.is_available() else "cpu"
    net = models.efficientnet_b0(weights=None)
    net.classifier[1] = nn.Linear(net.classifier[1].in_features, len(train_image.CLASSES))
    net.load_state_dict(torch.load(weights, map_location=device, weights_only=True))
    net.to(device).eval()
    transform = transforms.Compose([transforms.ConvertImageDtype(torch.float), transforms.Resize(256),
                                    transforms.CenterCrop(224),
                                    transforms.Normalize([0.485, 0.456, 0.406], [0.229, 0.224, 0.225])])
    output = []
    with torch.no_grad():
        for case, paths, prediction_type in selected:
            scores = [torch.sigmoid(net(transform(read_image(str(p))).unsqueeze(0).to(device)))[0].cpu()
                      for p in paths]
            probabilities = torch.stack(scores).amax(dim=0).tolist()
            output.append({"modality": "image", "report_code": case["report_code"], "site": case["site"],
                           "input_time": case["report_created_at"], "prediction_type": prediction_type,
                           "training_sites": trained_sites, "model_sha256": digest,
                           "scores": dict(zip(train_image.CLASSES, probabilities))})
    path = Path(a.out)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as fh:
        for row in output:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(f"บันทึกคะแนนภาพ {len(output)} รายการ: {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
