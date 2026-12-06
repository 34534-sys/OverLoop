import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

from training import dataset, train_text


def row(i, site, day, category):
    return {"report_code": f"RP-{i:05d}", "site": site,
            "created_at": (datetime(2024, 1, 1, tzinfo=timezone.utc) + timedelta(days=day)).isoformat(),
            "text": "มีควันดำในช่วงกลางคืน", "category": category, "label_version": "1"}


class TextTraining(unittest.TestCase):
    def test_export_and_site_time_split(self):
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "text.jsonl")
            records = [row(i, f"site{i % 5}", i, train_text.CLASSES[i % 5]) for i in range(40)]
            with open(path, "w", encoding="utf-8") as fh:
                for r in records:
                    fh.write(json.dumps(r, ensure_ascii=False) + "\n")
            loaded, digest = train_text.load_export(path)
            self.assertEqual(len(loaded), len(records))
            self.assertEqual(len(digest), 64)
            parts = dataset.split(loaded, test_days=5, seed=1)
            self.assertFalse({r["site"] for r in parts["train"]} & {r["site"] for r in parts["test"]})
            self.assertFalse(train_text.readiness(parts)[0])
            self.assertEqual(train_text.main(["--export", path, "--out", os.path.join(directory, "run")]), 2)

    def test_per_class_metrics_do_not_invent_missing_precision(self):
        result = train_text.class_metrics(["burning", "dumping"], ["burning", "burning"])
        self.assertAlmostEqual(result["burning"]["precision"], 0.5)
        self.assertEqual(result["burning"]["recall"], 1)
        self.assertIsNone(result["dumping"]["precision"])
        self.assertEqual(result["dumping"]["recall"], 0)


if __name__ == "__main__":
    unittest.main()
