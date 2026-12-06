"""Train the LightGBM fusion ranker on decided cases and compare it with the rule baseline.

    pip install lightgbm
    python3 -m training.train_fusion --run runs/2026-12-06

Uses features.jsonl (signals strictly before each case opening) and only cases with an
independent admin training review: confirmed = 1, ruled_out = 0. A "not_found"
inspection is never automatically treated as a negative.
It refuses to train on too few confirmed cases and only reports test numbers it computed.
"""

import argparse
import json
import os
import sys

from . import metrics, multimodal

MIN_CONFIRMED = 50


def main(argv=None):
    ap = argparse.ArgumentParser(description="Train the fusion ranker")
    ap.add_argument("--run", required=True)
    ap.add_argument("--k", type=int, default=20)
    ap.add_argument("--predictions", help="cross-fitted image, text and satellite prediction JSONL")
    ap.add_argument("--text-export", help="reviewed, redacted text export used to verify text evidence time")
    a = ap.parse_args(argv)
    with open(os.path.join(a.run, "manifest.json"), encoding="utf-8") as fh:
        manifest = json.load(fh)
    if not manifest.get("temporal_provenance_complete"):
        print("ยังฝึกไม่ได้: export ต้องมีเวลา available_at ของทุกสัญญาณ เพื่อกันข้อมูลที่เข้าระบบหลังเปิดเคส")
        return 2
    with open(os.path.join(a.run, "features.jsonl"), encoding="utf-8") as fh:
        rows = [json.loads(l) for l in fh]
    decided = [r for r in rows if r.get("target") in (0, 1)]
    confirmed = sum(r["target"] == 1 for r in decided)
    ruled_out = sum(r["target"] == 0 for r in decided)
    if confirmed < MIN_CONFIRMED:
        print(f"ยังฝึกไม่ได้: มีเคสที่ทบทวนยืนยันแล้ว {confirmed} เคส ต้องมีอย่างน้อย {MIN_CONFIRMED}")
        return 2
    if ruled_out < MIN_CONFIRMED:
        print(f"ยังฝึกไม่ได้: มีเคสที่ทบทวนว่าไม่ใช่เหตุ {ruled_out} เคส ต้องมีอย่างน้อย {MIN_CONFIRMED}")
        return 2
    try:
        import lightgbm as lgb
    except ImportError:
        print("ต้องติดตั้ง lightgbm ก่อน (pip install lightgbm)")
        return 2
    split = {k: set(v) for k, v in manifest["fusion_split"].items()}
    coverage = None
    if a.predictions:
        if not a.text_export:
            print("ยังฝึก multimodal fusion ไม่ได้: ต้องระบุ --text-export เพื่อตรวจเวลาข้อความ")
            return 2
        try:
            coverage = multimodal.augment(decided, manifest, multimodal.load(a.predictions), multimodal.load(a.text_export))
        except (ValueError, KeyError, OSError) as exc:
            print(f"ยังฝึก multimodal fusion ไม่ได้: {exc}")
            return 2
    keys = sorted(decided[0]["features"])

    def xy(name):
        part = [r for r in decided if r["report_code"] in split[name]]
        return part, [[r["features"][k] for k in keys] for r in part], [r["target"] for r in part]

    _, xtr, ytr = xy("train")
    _, xva, yva = xy("val")
    test, xte, yte = xy("test")
    if not xtr or not xva or not xte or len(set(ytr)) < 2 or len(set(yva)) < 2 or len(set(yte)) < 2:
        print("ยังฝึกไม่ได้: train, val และ test ต้องมีเคสตรวจพบและไม่พบจริงทั้งสองกลุ่ม โดยแยกพื้นที่/เวลาแล้ว")
        return 2
    model = lgb.LGBMClassifier(n_estimators=300, learning_rate=0.05, num_leaves=15, min_child_samples=10,
                               random_state=manifest["seed"])
    model.fit(xtr, ytr, eval_set=[(xva, yva)], callbacks=[lgb.early_stopping(30, verbose=False)])
    probs = model.predict_proba(xte)[:, 1].tolist() if xte else []
    fused = metrics.evaluate_ranking(list(zip(probs, yte)), k=a.k)
    rule = metrics.evaluate_ranking([(r["score_at_open"] or 0, y) for r, y in zip(test, yte)], k=a.k)
    report = {"features": keys, "fusion": fused, "rule_baseline": rule, "ece": metrics.ece(probs, yte) if probs else None,
              "multimodal": a.predictions is not None, "modality_coverage": coverage,
              "use_mode": "shadow", "automatic_alerts_enabled": False, "route_model_trained": False,
              "output": "inspection_priority_candidate"}
    model.booster_.save_model(os.path.join(a.run, "fusion.txt"))
    json.dump(report, open(os.path.join(a.run, "fusion_report.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    print("ใช้แบบ shadow mode ก่อน: เปิดให้ช่วยเรียงคิวได้เมื่อชนะกฎเดิมบนชุดทดสอบ และไม่เพิ่มการแจ้งเตือนผิด")
    return 0


if __name__ == "__main__":
    sys.exit(main())
