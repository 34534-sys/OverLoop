import hashlib
import tempfile
import unittest
from pathlib import Path

from training import predict_image, train_image


class PredictImageSelectionTest(unittest.TestCase):
    def test_site_exclusion_and_photo_integrity(self):
        with tempfile.TemporaryDirectory() as tmp:
            photos = Path(tmp)
            (photos / "a_1.jpg").write_bytes(b"a")
            (photos / "b_1.jpg").write_bytes(b"b")
            digest_a = hashlib.sha256(b"a").hexdigest()
            digest_b = hashlib.sha256(b"b").hexdigest()
            exported = [
                {"report_code": "a", "site": "train", "created_at": "2025-01-01T00:00:00Z",
                 "training_consent": True, "photos": [{"n": 1, "sha256": digest_a}]},
                {"report_code": "b", "site": "held", "created_at": "2025-01-01T00:00:00Z",
                 "training_consent": True, "photos": [{"n": 1, "sha256": digest_b}]},
            ]
            cases = [{"report_code": code, "site": site, "report_created_at": "2025-01-01T00:00:00Z",
                      "case_opened_at": "2025-01-02T00:00:00Z"}
                     for code, site in (("a", "train"), ("b", "held"))]
            model = {"export_sha256": "x", "split": {"train": ["a"], "val": ["a2"]}}
            exported.append({"report_code": "a2", "site": "train", "created_at": "2025-01-01T00:00:00Z"})
            fusion = {"fusion_split": {"train": ["a"], "val": ["b"], "test": []}}
            sites, selected = predict_image.select(model, {"classes": train_image.CLASSES}, exported,
                                                    fusion, cases, "x", photos)
            self.assertEqual(sites, ["train"])
            self.assertEqual([(x[0]["report_code"], x[2]) for x in selected], [("b", "held_out")])
            (photos / "b_1.jpg").write_bytes(b"tampered")
            with self.assertRaisesRegex(ValueError, "SHA-256 differs"):
                predict_image.select(model, {"classes": train_image.CLASSES}, exported, fusion, cases, "x", photos)


if __name__ == "__main__":
    unittest.main()
