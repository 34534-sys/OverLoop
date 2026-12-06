import csv
import tempfile
import unittest
from pathlib import Path

from training.pretrain_burn_scar import read_index


class BurnScarSample(unittest.TestCase):
    def test_rejects_fire_overlap_across_splits(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ("a", "b", "c"):
                (root / f"{name}.tif").touch()
            rows = [{"fire_id": fire, "split": part, "image_path": f"{name}.tif", "mask_path": f"{name}.tif"}
                    for name, fire, part in (("a", "same", "train"), ("b", "same", "val"), ("c", "other", "test"))]
            with (root / "index.csv").open("w", newline="", encoding="utf-8") as fh:
                writer = csv.DictWriter(fh, fieldnames=rows[0])
                writer.writeheader()
                writer.writerows(rows)
            with self.assertRaisesRegex(ValueError, "overlap"):
                read_index(root)


if __name__ == "__main__":
    unittest.main()
