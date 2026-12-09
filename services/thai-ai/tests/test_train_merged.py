import json
import tempfile
import unittest
from pathlib import Path

import torch
from PIL import Image

from training import mm_model, train_merged
from training.merged_model import CLASSES


def row(rid, path, split, labels, sources=None, group="g"):
    full = {c: labels.get(c) for c in CLASSES}
    return {"id": rid, "source": "s", "path": str(path), "split": split, "group": group, "labels": full,
            "label_source": sources or {c: "human" for c, v in full.items() if v is not None}}


class MetricsTest(unittest.TestCase):
    def test_classes_without_human_test_labels_are_not_evaluated(self):
        rows = [row(f"t{i}", "x", "test", {"smoke": i % 2}) for i in range(4)]
        probs = [[0.9 if i % 2 else 0.1] + [0.5] * 6 for i in range(4)]
        out = train_merged.class_metrics(probs, rows)
        self.assertEqual(out["smoke"]["auroc"], 1.0)
        self.assertEqual(out["smoke"]["positives"], 2)
        self.assertEqual(out["truck"], "not_evaluated")

    def test_recommend_needs_strictly_higher_mean_auprc(self):
        a = {"smoke": {"auprc": 0.8}, "fire": {"auprc": 0.6}, "truck": "not_evaluated"}
        b = {"smoke": {"auprc": 0.9}, "fire": {"auprc": 0.5}, "truck": "not_evaluated"}
        self.assertEqual(train_merged.recommend(a, b), "partial")  # equal means
        b["fire"]["auprc"] = 0.51
        self.assertEqual(train_merged.recommend(a, b), "pseudo")
        self.assertEqual(train_merged.recommend({"smoke": {"auprc": None}}, {"smoke": {"auprc": 0.9}}), "partial")


class RunTest(unittest.TestCase):
    def test_both_runs_share_splits_and_save_loadable_checkpoints(self):
        root = Path(tempfile.mkdtemp())
        rows = []
        for i in range(20):
            p = root / f"{i}.png"
            Image.new("RGB", (36, 36), (250 if i % 2 else 10, 60, 60)).save(p)
            split = "train" if i < 12 else "val" if i < 16 else "test"
            if split == "train" and i >= 8:
                rows.append(row(f"r{i}", p, split, {"smoke": i % 2}, {"smoke": "pseudo"}, group=f"g{i}"))
                rows[-1]["pseudo"] = {"confidence": 0.97, "per_class": {"smoke": 0.97},
                                      "teacher_sha256": "a" * 64, "teacher_training_sites": ["g0"]}
            else:
                rows.append(row(f"r{i}", p, split, {"smoke": i % 2}, group=f"g{i}"))
        manifest = root / "manifest.jsonl"
        manifest.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
        out = root / "out"
        report = train_merged.run(manifest, out, epochs=1, size=32, batch=4, pretrained=False)
        self.assertEqual(report["counts"], {"train": 12, "val": 4, "test": 4})
        self.assertEqual(set(report["runs"]), {"partial", "pseudo"})
        self.assertEqual(report["runs"]["partial"]["test"]["truck"], "not_evaluated")
        self.assertEqual(set(report["pseudo_added"]), {"smoke"})
        self.assertEqual(report["pseudo_added"]["smoke"]["added"], 4)
        self.assertAlmostEqual(report["pseudo_added"]["smoke"]["mean_confidence"], 0.97)
        self.assertAlmostEqual(report["pseudo_fraction"], 4 / 12)
        self.assertTrue(report["not_case_outcome"])
        self.assertIn(report["recommended"], ("partial", "pseudo"))
        for mode in ("partial", "pseudo"):
            state = torch.load(out / f"{mode}_image.pt", map_location="cpu", weights_only=True)
            body, _, _ = mm_model.efficientnet_image(False)
            body.load_state_dict(mm_model.image_body_state(state), strict=True)
        self.assertTrue((out / "merged_report.json").is_file())

    def test_refuses_a_non_empty_output_folder(self):
        out = Path(tempfile.mkdtemp())
        (out / "x").write_text("x")
        with self.assertRaisesRegex(ValueError, "must be empty"):
            train_merged.run(out / "missing.jsonl", out)


class SatelliteRunTest(unittest.TestCase):
    def test_satellite_manifest_trains_the_satellite_student(self):
        import numpy as np

        root = Path(tempfile.mkdtemp())
        rows = []
        for split, n in (("train", 12), ("val", 6), ("test", 6)):
            for i in range(n):
                p = root / f"{split}{i}.npy"
                x = np.zeros((5, 32, 32), dtype=np.float32)
                x[2:4] = 0.8 if i % 2 else 0.1
                x[4] = 1
                np.save(p, x)
                rows.append({"id": f"{split}{i}", "modality": "satellite", "source": "burn2scar", "path": str(p),
                             "split": split, "group": f"{split}{i}", "labels": {"visible_change": i % 2},
                             "label_source": {"visible_change": "human"}})
        manifest = root / "manifest.jsonl"
        manifest.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")
        out = root / "out"
        report = train_merged.run(manifest, out, epochs=1)
        self.assertEqual(report["classes"], ["visible_change"])
        self.assertEqual(report["task"], "visible_satellite_change")
        self.assertTrue((out / "partial_satellite.pt").is_file())
        self.assertTrue((out / "pseudo_satellite.pt").is_file())
        self.assertIsInstance(report["runs"]["partial"]["test"]["visible_change"], dict)


if __name__ == "__main__":
    unittest.main()
