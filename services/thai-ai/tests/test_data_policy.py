import unittest

from training import data_policy


def sample(number, origin="real", split="train", label_source="human", modality="image"):
    row = {"id": str(number), "modality": modality, "origin": origin, "split": split,
           "label_source": label_source, "source_url": "https://zenodo.org/records/18301651",
           "license": "CC-BY-4.0"}
    if label_source == "pseudo":
        row.update(confidence=0.96, teacher_sha256="a" * 64,
                   site=f"site-{number}", teacher_training_sites=["other-site"])
    return row


class DataPolicy(unittest.TestCase):
    def test_forty_percent_combined_weak_training_is_allowed(self):
        counts = data_policy.validate([sample(1), sample(2), sample(3),
                                       sample(4, "synthetic", label_source="synthetic"),
                                       sample(5, label_source="pseudo"), sample(6, split="val")])
        self.assertEqual(counts["image"]["synthetic"], 1)
        self.assertEqual(counts["image"]["weak_total"], 2)

    def test_over_forty_percent_combined_weak_training_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "exceeds 40%"):
            data_policy.validate([sample(1), sample(2),
                                  sample(3, "synthetic", label_source="synthetic"),
                                  sample(4, label_source="pseudo")])

    def test_pseudo_labels_need_confidence_and_teacher(self):
        row = sample(1, label_source="pseudo")
        row["confidence"] = 0.9
        with self.assertRaisesRegex(ValueError, "confidence"):
            data_policy.validate([row])

    def test_pseudo_teacher_cannot_have_trained_on_target_site(self):
        row = sample(1, label_source="pseudo")
        row["teacher_training_sites"] = ["site-1"]
        with self.assertRaisesRegex(ValueError, "trained on target site"):
            data_policy.validate([row])

    def test_validation_and_fusion_need_real_human_labels(self):
        with self.assertRaisesRegex(ValueError, "validation/test"):
            data_policy.validate([sample(1, "synthetic", "val", "synthetic")])
        with self.assertRaisesRegex(ValueError, "fusion outcome"):
            data_policy.validate([sample(1, label_source="pseudo", modality="fusion")])

    def test_restrict_unknown_license(self):
        row = sample(1)
        row["license"] = "CC-BY-NC-ND-4.0"
        with self.assertRaisesRegex(ValueError, "license"):
            data_policy.validate([row])


if __name__ == "__main__":
    unittest.main()
