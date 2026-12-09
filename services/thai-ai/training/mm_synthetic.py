"""Write a small, clearly synthetic export bundle for smoke-testing the multimodal trainer.

python3 -m training.mm_synthetic --out /tmp/mm-synthetic --sites 80 --seed 0

Everything written here is synthetic. data_policy rejects synthetic rows in validation
and test, and train_multimodal accepts this bundle only with --tiny-encoders, which
marks the report synthetic: true. Never mix these files with real exports.
"""

import argparse
import hashlib
import json
import random
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

START = datetime(2026, 1, 1, tzinfo=timezone.utc)


def iso(t):
    return t.isoformat().replace("+00:00", "Z")


def _jsonl(path, rows):
    with open(path, "w", encoding="utf-8") as fh:
        for row in rows:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")


def write(out, sites=80, per_site=3, seed=0):
    import numpy as np
    import torch
    from torchvision.io import write_jpeg

    rng = random.Random(seed)
    gen = torch.Generator().manual_seed(seed)
    out = Path(out)
    (out / "photos").mkdir(parents=True, exist_ok=True)
    (out / "chips").mkdir(exist_ok=True)
    reports, texts, sats = [], [], []
    for s in range(sites):
        site = f"c:SYN{s:03d}"
        base = START + timedelta(days=s * 200 / sites)
        for k in range(per_site):
            code = f"SYN{s:03d}{k}"
            target = rng.random() < 0.5
            created = base + timedelta(days=2 * k, hours=rng.randint(0, 12))
            opened = created + timedelta(days=1)
            signals = []
            for h in range(rng.randint(2, 5) if target else rng.randint(0, 2)):
                t = created - timedelta(days=rng.randint(1, 20))
                signals.append({"kind": "hotspot", "occurred_at": iso(t), "available_at": iso(t + timedelta(hours=3)),
                                "strength": 1.0, "night": rng.random() < (0.6 if target else 0.2),
                                "distance_m": float(rng.randint(100, 900)), "source_ref": f"{code}-h{h}"})
            hotspots = []
            if rng.random() < 0.75:
                for h in range(rng.randint(1, 6) if target else rng.randint(1, 2)):
                    t = created - timedelta(days=rng.randint(1, 60), hours=rng.randint(0, 23))
                    hotspots.append({"cell_di": rng.randint(-1, 1), "cell_dj": rng.randint(-1, 1),
                                     "acquired_at": iso(t), "available_at": iso(t + timedelta(hours=3)),
                                     "confidence": "nominal", "frp": round(rng.uniform(0.5, 4.0), 2),
                                     "night": rng.random() < (0.8 if target else 0.2),
                                     "distance_m": float(rng.randint(50, 900)), "facility_m": float(rng.randint(500, 20000)),
                                     "facility_type": rng.choice(["101", "105", "106"]), "facilities_5km": rng.randint(0, 3)})
            photos = []
            if rng.random() < 0.8:
                for n in range(1, rng.randint(1, 3) + 1):
                    img = torch.randint(0, 30, (3, 32, 32), dtype=torch.uint8, generator=gen) + 60
                    img[0] += 140 if target else 0  # a synthetic cue, not a real visual feature
                    path = out / "photos" / f"{code}_{n}.jpg"
                    write_jpeg(img, str(path))
                    photos.append({"n": n, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
            if rng.random() < 0.8:
                texts.append({"report_code": code, "site": site, "created_at": iso(created),
                              "labelled_at": iso(created + timedelta(hours=2)), "label_version": "1", "origin": "synthetic",
                              "category": rng.choice(["burning", "dumping"]) if target else rng.choice(["smell", "unrelated"]),
                              "text": "เห็นควันดำและไฟเผาขยะ" if target else "ได้กลิ่นเล็กน้อย ไม่เห็นควัน"})
            if rng.random() < 0.7:
                sid, ref, observed = f"sig-{code}", f"sat-{code}", created - timedelta(days=3)
                chip = np.random.default_rng(seed * 100000 + s * 10 + k).random((5, 16, 16)).astype("float32") * 0.2
                if target:
                    chip[2:4] += 0.5
                chip[4] = 1.0
                np.save(out / "chips" / f"{sid}.npy", chip)
                sats.append({"signal_id": sid, "source_ref": ref, "site": site, "lat": 13.0 + s * 0.01,
                             "lng": 100.0 + k * 0.01, "observed_at": iso(observed),
                             "before_id": f"S2A_SYN_{code}_B", "after_id": f"S2A_SYN_{code}_A",
                             "quality": "usable", "label_version": "1", "origin": "synthetic",
                             "visible": "burn_scar" if target else "no_clear_change"})
                signals.append({"kind": "satellite_change", "occurred_at": iso(observed),
                                "available_at": iso(observed + timedelta(hours=6)), "strength": 0.6 if target else 0.2,
                                "night": False, "distance_m": None, "source_ref": ref})
            reports.append({"report_code": code, "case_code": f"CS-{code}", "site": site, "province": "สมุทรปราการ",
                            "kind": "smoke", "created_at": iso(created), "training_consent": True, "photos": photos,
                            "annotation": {"label_version": "1", "visible": ["smoke", "fire"] if target else ["none"],
                                           "quality": "usable"},
                            "outcome": "confirmed" if target else "not_found",
                            "score_at_open": rng.randint(50, 90) if target else rng.randint(20, 70),
                            "case_opened_at": iso(opened), "signals": signals, "hotspots": hotspots, "label_version": "1",
                            "training_target": 1 if target else 0, "origin": "synthetic"})
    _jsonl(out / "reports.jsonl", reports)
    _jsonl(out / "text.jsonl", texts)
    _jsonl(out / "satellite.jsonl", sats)
    (out / "SYNTHETIC.txt").write_text("ข้อมูลจำลองทั้งหมด ห้ามใช้เทรนหรือรายงานผลจริง\n", encoding="utf-8")
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", required=True)
    ap.add_argument("--sites", type=int, default=80)
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args(argv)
    print(write(a.out, sites=a.sites, seed=a.seed))
    return 0


if __name__ == "__main__":
    sys.exit(main())
