import unittest

from training import multimodal


OPEN = "2026-10-02T12:00:00+00:00"
BEFORE = "2026-10-02T11:00:00+00:00"
SOURCE = "2026-10-02T10:00:00+00:00"


def fixture():
    rows = []
    split = {"train": [], "val": [], "test": []}
    for part, names in (("train", "AB"), ("val", "CD"), ("test", "EF")):
        for target, name in enumerate(names):
            code = "RP-" + name
            rows.append({"report_code": code, "site": name, "target": target,
                         "case_opened_at": OPEN, "report_created_at": SOURCE,
                         "satellite_signal_times": {"sat-" + name: SOURCE},
                         "features": {"hotspot_days_90": 1}})
            split[part].append(code)
    manifest = {"fusion_split": split}
    preds = []
    for row in rows:
        for mod, classes in multimodal.SCORES.items():
            preds.append({"modality": mod, "report_code": row["report_code"], "site": row["site"],
                          "prediction_type": "out_of_fold" if row["site"] in "AB" else "held_out",
                          "training_sites": ["B" if row["site"] == "A" else "A"],
                          "model_sha256": "a" * 64, "input_time": BEFORE,
                          "source_ref": "sat-" + row["site"] if mod == "satellite" else None,
                          "scores": {cls: 0.8 for cls in classes}})
    text = [{"report_code": r["report_code"], "site": r["site"], "label_version": "1", "labelled_at": SOURCE}
            for r in rows]
    return rows, manifest, preds, text


class MultimodalJoin(unittest.TestCase):
    def test_joins_all_three_predictions_with_missingness_features(self):
        rows, manifest, preds, text = fixture()
        coverage = multimodal.augment(rows, manifest, preds, text)
        self.assertEqual(coverage["test"]["satellite"], {0: 1, 1: 1})
        self.assertEqual(rows[0]["features"]["image_smoke_p"], 0.8)
        self.assertEqual(rows[0]["features"]["text_burning_p"], 0.8)
        self.assertEqual(rows[0]["features"]["satellite_visible_change_p"], 0.8)

    def test_rejects_future_input_and_training_site_leakage(self):
        for change, message in (({"input_time": "2026-10-03T00:00:00+00:00"}, "later"),
                                ({"training_sites": ["A"]}, "trained on evaluation site")):
            rows, manifest, preds, text = fixture()
            preds[0].update(change)
            with self.assertRaisesRegex(ValueError, message):
                multimodal.augment(rows, manifest, preds, text)

    def test_requires_each_modality_in_held_out_cases(self):
        rows, manifest, preds, text = fixture()
        preds = [p for p in preds if not (p["report_code"] == "RP-F" and p["modality"] == "text")]
        with self.assertRaisesRegex(ValueError, "each modality"):
            multimodal.augment(rows, manifest, preds, text)

    def test_rejects_text_redacted_after_case_opening(self):
        rows, manifest, preds, text = fixture()
        text[0]["labelled_at"] = "2026-10-03T00:00:00+00:00"
        with self.assertRaisesRegex(ValueError, "predates its source evidence"):
            multimodal.augment(rows, manifest, preds, text)


if __name__ == "__main__":
    unittest.main()
