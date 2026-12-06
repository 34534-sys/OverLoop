import tempfile
import unittest
import json
from pathlib import Path

from training import train_all


class TrainAll(unittest.TestCase):
    def test_missing_reviewed_data_never_creates_bundle(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("reports", "text", "satellite"):
                (root / f"{name}.jsonl").write_text("", encoding="utf-8")
            (root / "inventory.jsonl").write_text("", encoding="utf-8")
            (root / "photos").mkdir()
            out = root / "out"
            status = train_all.main(["--reports", str(root / "reports.jsonl"), "--photos", str(root / "photos"),
                                     "--text", str(root / "text.jsonl"), "--satellite", str(root / "satellite.jsonl"),
                                     "--inventory", str(root / "inventory.jsonl"),
                                     "--out", str(out)])
            self.assertEqual(status, 2)
            self.assertFalse((out / "component_bundle.json").exists())

    def test_text_requires_real_checkpoint_weights(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "text" / "text_model").mkdir(parents=True)
            (root / "text" / "text_model.json").write_text("{}", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "weights are missing"):
                train_all.artifact_files(root, "text")

    def test_bundle_requires_held_out_fusion_evaluation(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for component, relative in (("image", "radar/image_model.json"),
                                        ("text", "text/text_model.json"),
                                        ("satellite", "satellite/satellite_model.json")):
                path = root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps({"test": {"metric": 0.5}}), encoding="utf-8")
            (root / "radar" / "fusion_report.json").write_text(json.dumps({
                "fusion": {"enough_data": False}, "rule_baseline": {"enough_data": False}}), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "held-out evaluation"):
                train_all.verify_evaluations(root)

    def test_multimodal_bundle_requires_all_modality_coverage(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for relative in ("radar/image_model.json", "text/text_model.json", "satellite/satellite_model.json"):
                path = root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps({"test": {"metric": 0.5}}), encoding="utf-8")
            (root / "radar" / "fusion_report.json").write_text(json.dumps({
                "fusion": {"enough_data": True}, "rule_baseline": {"enough_data": True},
                "multimodal": True, "modality_coverage": {}}), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "coverage"):
                train_all.verify_evaluations(root, multimodal_required=True)
            coverage = {part: {mod: {"0": 1, "1": 1} for mod in ("image", "text", "satellite")}
                        for part in ("train", "val", "test")}
            (root / "radar" / "fusion_report.json").write_text(json.dumps({
                "fusion": {"enough_data": True}, "rule_baseline": {"enough_data": True},
                "multimodal": True, "modality_coverage": coverage}), encoding="utf-8")
            train_all.verify_evaluations(root, multimodal_required=True)

    def test_inventory_must_match_actual_trainer_splits(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "radar").mkdir()
            (root / "radar" / "manifest.json").write_text(json.dumps({
                "split": {"train": ["RP-1"], "val": [], "test": []},
                "fusion_split": {"train": ["RP-1"], "val": [], "test": []}}), encoding="utf-8")
            text_path = root / "text.jsonl"
            text_path.write_text(json.dumps({"report_code": "RP-T", "site": "text-site",
                "created_at": "2026-01-01T00:00:00Z", "text": "พบควัน", "category": "burning",
                "label_version": "1"}) + "\n", encoding="utf-8")
            sat_path = root / "satellite.jsonl"
            sat_path.write_text(json.dumps({"signal_id": "SAT-1", "site": "sat-site", "lat": 13.0,
                "lng": 101.0, "observed_at": "2026-01-01T00:00:00Z", "before_id": "S2A_before",
                "after_id": "S2A_after", "visible": "no_clear_change", "quality": "usable",
                "label_version": "1"}) + "\n", encoding="utf-8")
            rows = [{"modality": mod, "id": code, "split": part} for mod, code, part in
                    (("image", "RP-1", "train"), ("fusion", "RP-1", "train"),
                     ("text", "RP-T", "test"), ("satellite", "SAT-1", "test"))]
            train_all.verify_inventory_coverage(root, rows, text_path, sat_path, 0)
            rows[0]["id"] = "unrelated-public-image"
            with self.assertRaisesRegex(ValueError, "does not match"):
                train_all.verify_inventory_coverage(root, rows, text_path, sat_path, 0)


if __name__ == "__main__":
    unittest.main()
