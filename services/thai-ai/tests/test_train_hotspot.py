import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from training import hotspot_dataset as hd, train_hotspot


def fake_dataset(root, n=600, seed=0):
    """Synthetic arrays for a smoke test only (shape check, not a result)."""
    rng = np.random.default_rng(seed)
    y = (rng.random(n) < 0.2).astype(np.int8)
    seq = rng.normal(size=(n, hd.STEPS, len(hd.STEP_FEATURES))).astype(np.float32)
    seq[:, :, 4] += y[:, None] * 2
    split = rng.integers(0, len(hd.PARTS), n).astype(np.int8)
    np.savez_compressed(root / "hotspot_dataset.npz", seq=seq, seq_len=rng.integers(1, hd.STEPS + 1, n).astype(np.int8),
                        y=y, split=split, x_app=np.zeros((n, len(hd.APP_FEATURES)), np.float32))
    manifest = {"npz": "hotspot_dataset.npz", "npz_sha256": hd.sha256(root / "hotspot_dataset.npz"),
                "counts": {}, "counts_natural": {}, "dropped": {}, "rules": {}, "source": "synthetic",
                "acknowledgement": "", "label": {"meaning": ""}}
    (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")


class TrainHotspotTest(unittest.TestCase):
    def test_smoke_run_writes_weights_and_reports(self):
        with tempfile.TemporaryDirectory() as tmp:
            data, out = Path(tmp) / "data", Path(tmp) / "out"
            data.mkdir()
            fake_dataset(data)
            self.assertEqual(train_hotspot.main(["--data", str(data), "--out", str(out), "--epochs", "2"]), 0)
            report = json.loads((out / "hotspot_net.json").read_text(encoding="utf-8"))
            self.assertEqual(report["model_sha256"], hd.sha256(out / "hotspot_model.pt"))
            self.assertIn("test", report["results"])
            self.assertTrue((out / "report.json").is_file())

    def test_refuses_a_tampered_dataset(self):
        with tempfile.TemporaryDirectory() as tmp:
            data = Path(tmp) / "data"
            data.mkdir()
            fake_dataset(data)
            with open(data / "hotspot_dataset.npz", "ab") as fh:
                fh.write(b"x")
            self.assertEqual(train_hotspot.main(["--data", str(data), "--out", str(Path(tmp) / "o")]), 2)


if __name__ == "__main__":
    unittest.main()
