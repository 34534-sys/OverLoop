import unittest
from pathlib import Path

from training.pretrain_aerial_waste import split_groups


class AerialWasteSplit(unittest.TestCase):
    def test_neighboring_tiles_stay_in_one_split(self):
        paths = [Path(f"clipped_image_{group}_tile_{tile}_0.tif")
                 for group in range(30) for tile in (0, 256, 512)]
        parts = split_groups(paths, seed=42)
        self.assertEqual(sum(len(groups) for groups in parts.values()), 30)
        self.assertEqual(set(parts["train"]) & set(parts["val"]), set())
        self.assertEqual(set(parts["train"]) & set(parts["test"]), set())
        self.assertEqual(set(parts["val"]) & set(parts["test"]), set())


if __name__ == "__main__":
    unittest.main()
