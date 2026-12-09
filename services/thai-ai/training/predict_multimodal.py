"""Score open cases with a trained multimodal checkpoint and post shadow scores to the API.

python3 -m training.predict_multimodal --model runs/mm-v1 --reports reports.jsonl --photos photos/ \
  --text text-labels.jsonl --satellite satellite-labels.jsonl --chips chips/ --out scores.json \
  [--post https://<api-host>/api/v1/internal/model-scores]   # token read from MODEL_SCORES_TOKEN

Each reason is the measured change in probability when that modality is masked.
Scores are inspection-priority candidates for officers' shadow view; they never order the queue.
"""

import argparse
import json
import os
import sys
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener

from . import hotspot_dataset, mm_dataset, multimodal, run, train_multimodal

REASON_LABELS = {"photos": "รูปจากผู้แจ้ง", "text": "เรื่องที่เล่า", "satellite": "ภาพดาวเทียม",
                 "hotspots": "ประวัติจุดความร้อนจากดาวเทียม"}
POST_CHUNK = 200


OPEN_STATUSES = ("open", "inspecting")


def _open_case(r):
    if not (r.get("case_code") and r.get("training_target") is None and r.get("training_consent")):
        return False
    if "case_status" in r:  # exports since the case-status field was added
        return r["case_status"] in OPEN_STATUSES
    return r.get("outcome") == "unknown"  # older export: closed cases cannot be told apart


def scoring_examples(records, texts, satellites, photos, chips):
    latest = {}  # one example per case: several reports can share one, keep the most recent report
    for r in records:
        if _open_case(r):
            key = r["case_code"]
            rank = (mm_dataset.moment(r["created_at"]), r["report_code"])
            if key not in latest or rank > latest[key][0]:
                latest[key] = (rank, r)
    latest = {k: r for k, (_, r) in latest.items()}
    cases = [run.case_row(r) for _, r in sorted(latest.items())]
    by_report = mm_dataset.index(records, "report_code", "report")
    by_text = mm_dataset.index(texts, "report_code", "text")
    by_ref = mm_dataset.index(satellites, "source_ref", "satellite")
    return [mm_dataset.example(c, None, by_report, by_text, by_ref, photos, chips) for c in cases]


def probabilities(model, examples, prep, temp, mask=()):
    return [train_multimodal.sigmoid(l / temp) for l in train_multimodal.logits(model, examples, prep, mask)]


def score(model, examples, prep, temp):
    full = probabilities(model, examples, prep, temp)
    without = {m: probabilities(model, examples, prep, temp, (m,)) for m in REASON_LABELS}
    rows = []
    for i, ex in enumerate(examples):
        rows.append({"case_code": ex["case_code"], "p_confirmed": round(full[i], 4),
                     "reasons": [{"modality": m, "label": REASON_LABELS[m], "delta": round(full[i] - without[m][i], 4)}
                                 for m in ex["inputs"]],
                     "inputs_present": ex["inputs"] + ["signals"]})
    return rows


def body(rows, report):
    return {"model_sha256": report["model_sha256"], "model_version": report["model"], "scores": rows}


class NoRedirect(HTTPRedirectHandler):
    """Never follow a redirect: X-Model-Token must only ever reach the host the operator named."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("ไม่ส่งคะแนนต่อไปยังที่อยู่อื่น")


OPENER = build_opener(NoRedirect)


def post(url, payload, token):
    parsed = urlparse(url)
    if parsed.scheme != "https" and parsed.hostname not in ("localhost", "127.0.0.1"):
        raise ValueError("ส่งคะแนนได้เฉพาะ https หรือ localhost")
    unknown = []
    for i in range(0, len(payload["scores"]), POST_CHUNK):
        chunk = {**payload, "scores": payload["scores"][i:i + POST_CHUNK]}
        req = Request(url, data=json.dumps(chunk, ensure_ascii=False).encode("utf-8"), method="POST",
                      headers={"Content-Type": "application/json", "X-Model-Token": token})
        with OPENER.open(req, timeout=60) as res:
            if not 200 <= res.status < 300:
                raise ValueError(f"API ตอบ {res.status}")
            try:
                unknown.extend(json.loads(res.read() or b"{}").get("unknown_cases") or [])
            except (ValueError, AttributeError):
                pass  # an older API without unknown_cases; the scores were still accepted
    return unknown


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    for name in ("--model", "--reports", "--photos", "--text", "--satellite", "--chips", "--out"):
        ap.add_argument(name, required=True)
    ap.add_argument("--post")
    a = ap.parse_args(argv)
    try:
        model_dir = Path(a.model)
        report = json.loads((model_dir / "mm_model.json").read_text(encoding="utf-8"))
        if a.post and (report.get("synthetic", True) is not False or report.get("tiny_encoders") is not False):
            raise ValueError("ห้ามส่งคะแนนจากโมเดลที่เทรนด้วยข้อมูลจำลอง")
        token = os.environ.get("MODEL_SCORES_TOKEN", "")
        if a.post and not token:
            raise ValueError("ต้องตั้งค่า MODEL_SCORES_TOKEN ในเครื่องที่ส่งคะแนน")
        weights = model_dir / "mm_model.pt"
        if mm_dataset.sha256(weights) != report["model_sha256"]:
            raise ValueError("ไฟล์โมเดลไม่ตรงกับ model_sha256 ในรายงาน")
        if report["signal_keys"] != list(mm_dataset.SIGNAL_KEYS):
            raise ValueError("ชุดสัญญาณของโมเดลไม่ตรงกับโค้ดปัจจุบัน")
        if report.get("hotspot_step_features") != list(hotspot_dataset.STEP_FEATURES):
            raise ValueError("โมเดลนี้เทรนก่อนมีข้อมูลจุดความร้อน หรือรูปแบบไม่ตรงกับโค้ดปัจจุบัน กรุณาเทรนใหม่")
        records, texts, sats = multimodal.load(a.reports), multimodal.load(a.text), multimodal.load(a.satellite)
        if a.post and any(r.get("origin") == "synthetic" for r in records + texts + sats):
            raise ValueError("ห้ามส่งคะแนนที่ใช้ข้อมูลจำลอง")
        examples = scoring_examples(records, texts, sats, a.photos, a.chips)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        print(f"ยังให้คะแนนไม่ได้: {exc}", file=sys.stderr)
        return 2
    if not examples:
        print("ไม่มีเคสที่เปิดอยู่และยังไม่ได้ทบทวน ไม่มีอะไรให้ให้คะแนน")
        return 0
    import torch

    from . import mm_model

    device = "cuda" if torch.cuda.is_available() else "cpu"
    tiny = report["tiny_encoders"]
    tokenizer = None
    if not tiny:
        from transformers import AutoTokenizer
        tokenizer = AutoTokenizer.from_pretrained(report["text_model"])
    model = mm_model.RadarMultimodal(len(mm_dataset.SIGNAL_KEYS), tiny=tiny, pretrained=False,
                                     text_model=report["text_model"] or mm_model.BASE_TEXT_MODEL)
    model.load_state_dict(torch.load(weights, map_location=device, weights_only=True))
    model.to(device).eval()

    def prep(chunk):
        return {k: v.to(device) for k, v in mm_dataset.to_batch(chunk, tiny, report["signal_mean"], report["signal_std"], tokenizer).items()}

    payload = body(score(model, examples, prep, report["temperature"]), report)
    path = Path(a.out)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    if a.post:
        try:
            unknown = post(a.post, payload, token)
            if unknown:
                print(f"ข้ามเคสที่ไม่พบในระบบ {len(unknown)} เคส", file=sys.stderr)
        except (OSError, ValueError) as exc:
            print(f"ส่งคะแนนไม่สำเร็จ: {exc}", file=sys.stderr)
            return 2
    print(f"ให้คะแนน {len(payload['scores'])} เคส: {path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
