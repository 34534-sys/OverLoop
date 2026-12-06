import tempfile
import unittest
from pathlib import Path

from training import pretrain_dfire


class DFireLabelsTest(unittest.TestCase):
    def test_yolo_classes_become_smoke_and_fire_targets(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "a.txt"
            p.write_text("0 0.5 0.5 0.1 0.1\n0 0.2 0.2 0.1 0.1\n", encoding="utf-8")
            self.assertEqual(pretrain_dfire.targets(p), [1.0, 0.0])
            p.write_text("1 0.5 0.5 0.1 0.1\n0 0.1 0.1 0.1 0.1\n", encoding="utf-8")
            self.assertEqual(pretrain_dfire.targets(p), [1.0, 1.0])
            p.write_text("", encoding="utf-8")
            self.assertEqual(pretrain_dfire.targets(p), [0.0, 0.0])
            self.assertEqual(pretrain_dfire.targets(Path(tmp) / "missing.txt"), [0.0, 0.0])

    def test_unknown_class_id_is_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "a.txt"
            p.write_text("2 0.5 0.5 0.1 0.1\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "class"):
                pretrain_dfire.targets(p)

    def test_third_party_public_dataset_images_are_excluded(self):
        self.assertTrue(pretrain_dfire.approved("AoF06723.jpg"))
        self.assertTrue(pretrain_dfire.approved("WEB09440.jpg"))
        self.assertFalse(pretrain_dfire.approved("PublicDataset00012.jpg"))

    def test_validation_keeps_neighbouring_frames_together(self):
        names = [f"AoF{n:05d}.jpg" for n in range(0, 2000, 7)] + [f"WEB{n:05d}.jpg" for n in range(0, 900, 3)]
        train, val = pretrain_dfire.split_train_val(names, seed=1)
        self.assertEqual(sorted(train + val), sorted(names))
        self.assertTrue(val)
        groups = lambda xs: {pretrain_dfire.group(n) for n in xs}
        self.assertEqual(groups(train) & groups(val), set())
        self.assertEqual(pretrain_dfire.group("AoF06723.jpg"), pretrain_dfire.group("AoF06799.jpg"))
        self.assertNotEqual(pretrain_dfire.group("AoF06723.jpg"), pretrain_dfire.group("WEB06723.jpg"))


if __name__ == "__main__":
    unittest.main()
