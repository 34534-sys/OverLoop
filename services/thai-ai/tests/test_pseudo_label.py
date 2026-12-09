import unittest

from training import data_policy, pseudo_label
from training.merged_model import CLASSES


def row(rid, group, split, labels):
    full = {c: labels.get(c) for c in CLASSES}
    return {"id": rid, "modality": "image", "source": "s", "source_url": "https://example.org", "license": "CC0-1.0",
            "group": group, "split": split, "labels": full,
            "label_source": {c: "human" for c, v in full.items() if v is not None}}


def dataset():
    rows = []
    for i in range(100):
        labels = {"smoke": i % 2}
        if i < 80:
            labels["fire"] = i % 2
        rows.append(row(f"r{i}", f"g{i // 10}", "train", labels))
    rows += [row(f"v{i}", "v0", "val", {"smoke": i % 2, "fire": i % 2}) for i in range(10)]
    rows += [row(f"t{i}", "t0", "test", {"smoke": i % 2, "fire": i % 2}) for i in range(10)]
    return rows


def probs_for(r):
    i = int(r["id"][1:])
    fire = 0.99 if i % 4 == 0 else 0.01 if i % 4 == 1 else 0.5
    return [0.99 if c in ("smoke", "truck") else fire if c == "fire" else 0.5 for c in CLASSES]


class FakeTeacher:
    def __init__(self):
        self.calls = []

    def __call__(self, teach, val, fold):
        taught = {r["group"] for r in teach}

        def score(rows):
            self.calls.append((taught, rows))
            return [probs_for(r) for r in rows]
        return score, f"{fold}" * 64


class FillTest(unittest.TestCase):
    def setUp(self):
        self.teacher = FakeTeacher()
        self.rows, self.info = pseudo_label.fill(dataset(), self.teacher)
        self.by_id = {r["id"]: r for r in self.rows}

    def test_a_teacher_never_scores_a_group_it_trained_on(self):
        self.assertEqual(len(self.teacher.calls), 5)
        for taught, scored in self.teacher.calls:
            self.assertFalse(taught & {r["group"] for r in scored})

    def test_val_and_test_are_never_scored_or_changed(self):
        for _, scored in self.teacher.calls:
            self.assertEqual({r["split"] for r in scored}, {"train"})
        for r in self.rows:
            if r["split"] != "train":
                self.assertNotIn("pseudo", r)
                self.assertEqual(set(r["label_source"].values()), {"human"})

    def test_only_confident_nulls_are_filled(self):
        self.assertEqual(self.by_id["r80"]["labels"]["fire"], 1)       # p 0.99
        self.assertEqual(self.by_id["r81"]["labels"]["fire"], 0)       # p 0.01
        self.assertIsNone(self.by_id["r82"]["labels"]["fire"])          # p 0.5
        self.assertEqual(self.by_id["r80"]["label_source"]["fire"], "pseudo")
        self.assertAlmostEqual(self.by_id["r81"]["pseudo"]["confidence"], 0.99)

    def test_human_labels_are_never_overwritten(self):
        self.assertEqual(self.by_id["r0"]["labels"]["smoke"], 0)        # teacher said 0.99
        self.assertEqual(self.by_id["r0"]["label_source"]["smoke"], "human")

    def test_classes_without_enough_human_labels_are_never_filled(self):
        self.assertTrue(all(r["labels"]["truck"] is None for r in self.rows))
        self.assertEqual(self.info["accepted"], 10)

    def test_inventory_passes_data_policy_and_tampering_fails(self):
        inv = pseudo_label.inventory(self.rows)
        counts = data_policy.validate(inv)
        self.assertEqual(counts["image"]["pseudo"], 10)
        bad = [dict(r) for r in inv]
        target = next(r for r in bad if r["label_source"] == "pseudo")
        target["teacher_training_sites"] = target["teacher_training_sites"] + [target["site"]]
        with self.assertRaisesRegex(ValueError, "trained on target site"):
            data_policy.validate(bad)


class UnitTest(unittest.TestCase):
    def test_model_is_chosen_by_modality(self):
        from training import merged_model, merged_satellite_model
        self.assertIs(pseudo_label.model_for([{"modality": "image"}]), merged_model)
        self.assertIs(pseudo_label.model_for([{"modality": "satellite"}]), merged_satellite_model)
        with self.assertRaises(ValueError):
            pseudo_label.model_for([{"modality": "image"}, {"modality": "satellite"}])

    def test_fill_works_for_a_single_satellite_class(self):
        rows = [{"id": f"s{i}", "modality": "satellite", "split": "train", "group": f"g{i % 10}",
                 "labels": {"visible_change": (i % 2) if i < 200 else None},
                 "label_source": {"visible_change": "human"} if i < 200 else {},
                 "source": "burn2scar", "source_url": "u", "license": "CC-BY-4.0"} for i in range(240)]

        def teacher(teach, val, fold):
            return (lambda rs: [[0.99] for _ in rs]), "sha"
        filled, info = pseudo_label.fill(rows, teacher, classes=("visible_change",))
        added = [r for r in filled if r["label_source"].get("visible_change") == "pseudo"]
        self.assertEqual(len(added), 40)
        self.assertTrue(all(r["labels"]["visible_change"] == 1 for r in added))

    def test_cap_keeps_the_most_confident_up_to_forty_percent(self):
        proposed = {f"r{i}": {"fire": (1, 0.95 + i * 0.005)} for i in range(8)}
        proposed["r0"]["smoke"] = (1, 0.999)  # lowest confidence still decides
        self.assertEqual(pseudo_label.cap(proposed, 10), {"r7", "r6", "r5", "r4"})

    def test_folds_need_enough_groups(self):
        with self.assertRaisesRegex(ValueError, "at least 5 training groups"):
            pseudo_label.assign_folds([row("a", "g1", "train", {"smoke": 1})])

    def test_fillable_counts_only_human_labels(self):
        rows = [row(f"r{i}", "g", "train", {"smoke": i % 2}) for i in range(40)]
        self.assertEqual(pseudo_label.fillable(rows), {"smoke"})
        rows[0]["label_source"]["smoke"] = "pseudo"
        self.assertEqual(pseudo_label.fillable(rows), set())


if __name__ == "__main__":
    unittest.main()
