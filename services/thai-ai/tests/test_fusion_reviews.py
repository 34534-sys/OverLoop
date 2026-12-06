import json
import os
import tempfile
import unittest

from training import train_fusion


class FusionReviews(unittest.TestCase):
    def test_requires_availability_provenance_before_training(self):
        with tempfile.TemporaryDirectory() as directory:
            with open(os.path.join(directory, "manifest.json"), "w", encoding="utf-8") as fh:
                json.dump({"seed": 1, "fusion_split": {"train": [], "val": [], "test": []},
                           "temporal_provenance_complete": False}, fh)
            with open(os.path.join(directory, "features.jsonl"), "w", encoding="utf-8") as fh:
                fh.write("")
            self.assertEqual(train_fusion.main(["--run", directory]), 2)
            self.assertFalse(os.path.exists(os.path.join(directory, "fusion.txt")))

    def test_not_found_is_never_a_negative_without_explicit_review(self):
        with tempfile.TemporaryDirectory() as directory:
            with open(os.path.join(directory, "manifest.json"), "w", encoding="utf-8") as fh:
                json.dump({"seed": 1, "fusion_split": {"train": [], "val": [], "test": []}}, fh)
            with open(os.path.join(directory, "features.jsonl"), "w", encoding="utf-8") as fh:
                for i in range(60):
                    fh.write(json.dumps({"report_code": f"RP-{i}", "outcome": "not_found", "target": None,
                                         "score_at_open": 50, "features": {"report_count_90": 1}}) + "\n")
            self.assertEqual(train_fusion.main(["--run", directory]), 2)
            self.assertFalse(os.path.exists(os.path.join(directory, "fusion.txt")))


if __name__ == "__main__":
    unittest.main()
