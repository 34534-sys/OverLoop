import json
import tempfile
import unittest
from collections import Counter
from pathlib import Path

from training import metrics, mm_synthetic, run


class RankingMetricsTest(unittest.TestCase):
    def test_auroc(self):
        self.assertEqual(metrics.auroc([0.9, 0.1], [1, 0]), 1.0)
        self.assertEqual(metrics.auroc([0.5, 0.5], [1, 0]), 0.5)
        self.assertIsNone(metrics.auroc([0.3, 0.4], [1, 1]))

    def test_auprc_is_average_precision(self):
        self.assertAlmostEqual(metrics.auprc([0.9, 0.8, 0.1], [1, 0, 1]), (1 + 2 / 3) / 2)
        self.assertIsNone(metrics.auprc([0.2], [0]))

    def test_brier(self):
        self.assertAlmostEqual(metrics.brier([1.0, 0.0, 0.5], [1, 0, 1]), 0.25 / 3)
        self.assertIsNone(metrics.brier([], []))


class SyntheticFixtureTest(unittest.TestCase):
    def test_fixture_is_marked_and_passes_the_run_gates(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = mm_synthetic.write(Path(tmp) / "syn", sites=80, seed=0)
            self.assertIn("ข้อมูลจำลอง", (root / "SYNTHETIC.txt").read_text(encoding="utf-8"))
            reports = [json.loads(l) for l in (root / "reports.jsonl").read_text(encoding="utf-8").splitlines()]
            self.assertTrue(all(r["origin"] == "synthetic" for r in reports))
            for name in ("text.jsonl", "satellite.jsonl"):
                rows = [json.loads(l) for l in (root / name).read_text(encoding="utf-8").splitlines()]
                self.assertTrue(rows)
                self.assertTrue(all(r["origin"] == "synthetic" for r in rows))
            out = Path(tmp) / "run"
            self.assertEqual(run.main(["--export", str(root / "reports.jsonl"), "--out", str(out)]), 0)
            manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            feats = {f["report_code"]: f for f in map(json.loads, (out / "features.jsonl").read_text(encoding="utf-8").splitlines())}
            train = Counter(feats[c]["target"] for c in manifest["fusion_split"]["train"])
            self.assertGreaterEqual(train[1], 50)
            self.assertGreaterEqual(train[0], 50)
            self.assertTrue(manifest["temporal_provenance_complete"])

    def test_same_seed_gives_identical_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            a = mm_synthetic.write(Path(tmp) / "a", sites=4, seed=0)
            b = mm_synthetic.write(Path(tmp) / "b", sites=4, seed=0)
            self.assertEqual((a / "reports.jsonl").read_bytes(), (b / "reports.jsonl").read_bytes())


if __name__ == "__main__":
    unittest.main()
