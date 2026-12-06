import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from training import train_satellite as sat


def row(i, days, lat, lng, visible="burn_scar"):
    return {"signal_id": f"s{i}", "site": f"c:{lat},{lng}", "lat": lat, "lng": lng,
            "observed_at": (datetime(2024, 1, 1, tzinfo=timezone.utc) + timedelta(days=days)).isoformat(),
            "before_id": f"S2A_before_{i}", "after_id": f"S2A_after_{i}", "quality": "usable",
            "label_version": "1", "visible": visible}


class SatelliteTraining(unittest.TestCase):
    def test_split_keeps_nearby_sites_and_future_apart(self):
        records = [row(i, i, 13 + i * 0.02, 101) for i in range(35)]
        records.append(row(99, 34, 13.0001, 101.0001, "no_clear_change"))
        parts = sat.split(records, test_days=5, seed=1)
        self.assertTrue({sat.group(x) for x in parts["train"]}.isdisjoint({sat.group(x) for x in parts["val"]}))
        self.assertTrue({sat.group(x) for x in parts["test"]}.isdisjoint({sat.group(x) for x in parts["train"]}))
        self.assertIn("s0", [x["signal_id"] for x in parts["dropped"]])

    def test_training_refuses_missing_real_labels(self):
        with tempfile.TemporaryDirectory() as directory:
            path = os.path.join(directory, "labels.jsonl")
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(json.dumps(row(1, 1, 13, 101)) + "\n")
            self.assertEqual(sat.main(["--export", path, "--out", os.path.join(directory, "run")]), 2)
            self.assertFalse(os.path.exists(os.path.join(directory, "run", "satellite_model.pt")))

    def test_chip_uses_actual_before_after_bands_and_cloud_mask(self):
        import numpy as np

        x = row(1, 1, 13, 101)
        scene = {"properties": {"grid:code": "MGRS-47PQR"}}
        values = [np.full((32, 32), value, dtype="uint16") for value in (8000, 2000, 4, 3000, 7000, 4)]
        with patch.object(sat, "read_band", side_effect=values):
            chip = sat.chip(x, {x["before_id"]: scene, x["after_id"]: scene})
        self.assertEqual(chip.shape, (5, 32, 32))
        self.assertAlmostEqual(float(chip[0, 0, 0]), 0.8)
        self.assertAlmostEqual(float(chip[3, 0, 0]), 0.7)
        self.assertEqual(float(chip[4, 0, 0]), 1)

    def test_one_epoch_training_writes_checkpoint_and_measured_test_counts(self):
        import numpy as np

        with tempfile.TemporaryDirectory() as directory:
            cache = os.path.join(directory, "chips")
            os.makedirs(cache)
            records = [row(i, i, 13 + i * 0.02, 101, "burn_scar" if i % 2 else "no_clear_change") for i in range(6)]
            for i, item in enumerate(records):
                x = np.full((5, 32, 32), 0.8 if i % 2 else 0.2, dtype="float32")
                x[4] = 1
                np.save(os.path.join(cache, item["signal_id"] + ".npy"), x)
            parts = {"train": records[:2], "val": records[2:4], "test": records[4:]}
            result = sat.train(parts, cache, directory, epochs=1, seed=1)
            self.assertTrue(os.path.exists(os.path.join(directory, "satellite_model.pt")))
            self.assertEqual(sum(result["test"][k] for k in ("tp", "fp", "fn", "tn")), 2)


if __name__ == "__main__":
    unittest.main()
