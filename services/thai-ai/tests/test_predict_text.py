import unittest

from training import predict_text, train_text


def text(code, site, labelled_at="2024-01-01T00:00:00Z"):
    return {"report_code": code, "site": site, "label_version": "1",
            "text": "พบควัน", "labelled_at": labelled_at}


def case(code, site):
    return {"report_code": code, "site": site,
            "case_opened_at": "2024-01-02T00:00:00Z"}


class TextPredictions(unittest.TestCase):
    def setUp(self):
        self.digest = "a" * 64
        self.report = {"classes": train_text.CLASSES, "export_sha256": self.digest,
                       "split": {"train": ["train"], "val": ["validation"], "test": []}}
        self.texts = [text("train", "s1"), text("validation", "s2"),
                      text("fold", "s3"), text("held", "s4")]
        self.cases = [case(row["report_code"], row["site"]) for row in self.texts]
        self.manifest = {"fusion_split": {"train": ["train", "validation", "fold"],
                                          "val": ["held"], "test": []}}

    def select(self):
        return predict_text.select(self.report, self.texts, self.manifest, self.cases, self.digest)

    def test_excludes_training_and_checkpoint_validation_sites(self):
        exposed, selected = self.select()
        self.assertEqual(exposed, ["s1", "s2"])
        self.assertEqual([(r["report_code"], kind) for r, _, kind in selected],
                         [("fold", "out_of_fold"), ("held", "held_out")])

    def test_rejects_checkpoint_selected_on_fusion_held_out_site(self):
        self.manifest["fusion_split"]["train"].remove("validation")
        self.manifest["fusion_split"]["val"].append("validation")
        with self.assertRaisesRegex(ValueError, "validation or test site"):
            self.select()

    def test_rejects_changed_export(self):
        with self.assertRaisesRegex(ValueError, "export differs"):
            predict_text.select(self.report, self.texts, self.manifest, self.cases, "b" * 64)

    def test_skips_text_reviewed_after_case_opened(self):
        self.texts[-1]["labelled_at"] = "2024-01-03T00:00:00Z"
        _, selected = self.select()
        self.assertEqual([r["report_code"] for r, _, _ in selected], ["fold"])


if __name__ == "__main__":
    unittest.main()
