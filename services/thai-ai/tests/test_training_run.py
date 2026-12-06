import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone

from training import run

T0 = datetime(2026, 9, 1, tzinfo=timezone.utc)


def line(i, site, outcome, score, consent=True, target=None, annotation=True):
    return json.dumps({
        "report_code": f"RP-{i:04d}", "site": site, "province": "ฉะเชิงเทรา", "kind": "burning",
        "created_at": (T0 + timedelta(days=i)).isoformat(), "training_consent": consent,
        "photos": [{"n": 1, "sha256": f"{i:064x}"}],
        "annotation": {"label_version": "1", "visible": ["smoke"], "quality": "usable"} if annotation else None,
        "outcome": outcome, "score_at_open": score, "case_opened_at": (T0 + timedelta(days=i, hours=5)).isoformat(),
        "training_target": target,
        "signals": [{"kind": "hotspot", "occurred_at": (T0 + timedelta(days=i, hours=-2)).isoformat(),
                     "available_at": (T0 + timedelta(days=i, hours=-1)).isoformat(),
                     "strength": 1, "night": True, "distance_m": 300, "source_ref": f"h{i}"},
                    {"kind": "report", "occurred_at": (T0 + timedelta(days=i, hours=10)).isoformat(),
                     "available_at": (T0 + timedelta(days=i, hours=10)).isoformat(),
                     "strength": 0.6, "source_ref": f"late{i}"},
                    {"kind": "document", "occurred_at": (T0 + timedelta(days=i, hours=-3)).isoformat(),
                     "available_at": (T0 + timedelta(days=i, hours=8)).isoformat(),
                     "strength": 0.9, "source_ref": f"backdated{i}"}],
        "label_version": "1",
    }, ensure_ascii=False)


class Run(unittest.TestCase):
    def test_manifest_and_honest_baseline_on_small_data(self):
        with tempfile.TemporaryDirectory() as d:
            exp = os.path.join(d, "export.jsonl")
            with open(exp, "w", encoding="utf-8") as fh:
                for i in range(12):
                    fh.write(line(i, f"c:{i % 6}", "confirmed" if i % 3 == 0 else "not_found", 80 - i,
                                  target=1 if i % 3 == 0 else None, annotation=i != 9) + "\n")
                fh.write(line(99, "c:x", "unknown", None, consent=False) + "\n")
            out = os.path.join(d, "run")
            buf = io.StringIO()
            with redirect_stdout(buf):
                self.assertEqual(run.main(["--export", exp, "--out", out, "--seed", "7", "--test-days", "3"]), 0)
            m = json.load(open(os.path.join(out, "manifest.json"), encoding="utf-8"))
            self.assertEqual(m["label_version"], "1")
            self.assertEqual(m["records"]["usable"], 11)
            self.assertEqual(len(m["export_sha256"]), 64)
            self.assertFalse(m["baseline"]["enough_data"])
            self.assertTrue(m["temporal_provenance_complete"])
            self.assertFalse(m["automatic_alerts_enabled"])
            self.assertFalse(m["route_model_trained"])
            self.assertIn("ยังไม่พอ", buf.getvalue())
            feats = [json.loads(l) for l in open(os.path.join(out, "features.jsonl"), encoding="utf-8")]
            self.assertEqual(len(feats), 4)
            self.assertIn("RP-0009", {f["report_code"] for f in feats})  # no photo annotation, still a reviewed case
            self.assertEqual(set(m["fusion_split"]), {"train", "val", "test", "dropped"})
            # The report 10 hours after the decision must not be a feature.
            self.assertTrue(all(f["features"]["report_count_90"] == 0 for f in feats))
            self.assertTrue(all(f["features"]["document_count_90"] == 0 for f in feats))
            self.assertTrue(all(f["target"] == 1 for f in feats))
            lab = [json.loads(l) for l in open(os.path.join(out, "labels.jsonl"), encoding="utf-8")]
            self.assertEqual({tuple(x["visible"]) for x in lab}, {("smoke",)})


if __name__ == "__main__":
    unittest.main()
