"""Score pre-case, reviewed Thai narratives with a held-out XLM-R checkpoint.

python3 -m training.predict_text --model runs/text-v1 --export text-labels.jsonl \
  --fusion-run runs/radar-v1 --out text-predictions.jsonl

The checkpoint's training sites must be a subset of fusion training sites. A
separate site-excluding checkpoint is needed for out-of-fold train predictions.
"""

import argparse
import hashlib
import json
import sys
from pathlib import Path

from . import multimodal, train_text


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def checkpoint(model_dir):
    root = Path(model_dir)
    candidates = [p for p in (root / "text_model").iterdir()
                  if p.is_file() and p.name.endswith((".safetensors", ".bin"))]
    if len(candidates) != 1:
        raise ValueError("text checkpoint must have exactly one weights file")
    return candidates[0]


def select(model_report, text_rows, fusion_manifest, fusion_rows, export_digest):
    if tuple(model_report.get("classes", ())) != train_text.CLASSES:
        raise ValueError("text checkpoint classes differ from the fusion contract")
    if model_report.get("export_sha256") != export_digest:
        raise ValueError("text export differs from the checkpoint training export")
    by_code = {r["report_code"]: r for r in text_rows}
    if len(by_code) != len(text_rows):
        raise ValueError("duplicate text report_code")
    split = model_report.get("split", {})
    trained_codes = split.get("train", [])
    validation_codes = split.get("val", [])
    exposed_codes = trained_codes + validation_codes
    if (not trained_codes or not validation_codes or len(set(exposed_codes)) != len(exposed_codes)
            or any(code not in by_code for code in exposed_codes)):
        raise ValueError("checkpoint training and validation splits cannot be verified from text export")
    trained_sites = {by_code[code]["site"] for code in exposed_codes}
    fsplit = {code: part for part in ("train", "val", "test")
              for code in fusion_manifest["fusion_split"][part]}
    fusion_train_sites = {r["site"] for r in fusion_rows if fsplit.get(r["report_code"]) == "train"}
    if not trained_sites <= fusion_train_sites:
        raise ValueError("text checkpoint trained on a fusion validation or test site")
    selected = []
    for row in fusion_rows:
        code = row["report_code"]
        part = fsplit.get(code)
        text = by_code.get(code)
        if not part or not text or text["site"] != row["site"] or row["site"] in trained_sites:
            continue
        if text.get("label_version") != "1" or not text.get("text"):
            continue
        if multimodal.moment(text["labelled_at"]) > multimodal.moment(row["case_opened_at"]):
            continue
        selected.append((row, text, "out_of_fold" if part == "train" else "held_out"))
    return sorted(trained_sites), selected


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--model", required=True)
    ap.add_argument("--export", required=True)
    ap.add_argument("--fusion-run", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    try:
        with open(Path(a.model) / "text_model.json", encoding="utf-8") as fh:
            report = json.load(fh)
        with open(Path(a.fusion_run) / "manifest.json", encoding="utf-8") as fh:
            manifest = json.load(fh)
        text_rows = multimodal.load(a.export)
        digest = sha256(a.export)
        fusion_rows = multimodal.load(str(Path(a.fusion_run) / "features.jsonl"))
        trained_sites, selected = select(report, text_rows, manifest, fusion_rows, digest)
        weights = checkpoint(a.model)
        digest = sha256(weights)
    except (OSError, ValueError, KeyError) as exc:
        print(f"ยังสร้างคะแนนข้อความไม่ได้: {exc}", file=sys.stderr)
        return 2
    if not selected:
        print("ไม่มีข้อความก่อนเปิดเคสจากพื้นที่ที่ checkpoint ไม่เคยฝึก", file=sys.stderr)
        return 2
    try:
        import torch
        from transformers import AutoModelForSequenceClassification, AutoTokenizer
    except ImportError:
        print("ต้องติดตั้ง torch และ transformers บนเครื่อง inference", file=sys.stderr)
        return 2
    model_path = str(Path(a.model) / "text_model")
    tokenizer = AutoTokenizer.from_pretrained(model_path)
    model = AutoModelForSequenceClassification.from_pretrained(model_path).eval()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model.to(device)
    output = []
    with torch.no_grad():
        for row, source, prediction_type in selected:
            inputs = tokenizer(source["text"], truncation=True, max_length=192, return_tensors="pt")
            probabilities = torch.softmax(model(**{k: v.to(device) for k, v in inputs.items()}).logits, dim=1)[0].cpu().tolist()
            output.append({"modality": "text", "report_code": row["report_code"], "site": row["site"],
                           "input_time": source["labelled_at"], "prediction_type": prediction_type,
                           "training_sites": trained_sites, "model_sha256": digest,
                           "scores": dict(zip(train_text.CLASSES, probabilities))})
    path = Path(a.out)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        for item in output:
            fh.write(json.dumps(item, ensure_ascii=False) + "\n")
    print(f"บันทึกคะแนนข้อความ {len(output)} รายการ: {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
