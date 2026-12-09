import csv
import gzip
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from training import hotspot_dataset as hd

HEAD = ["latitude", "longitude", "bright_ti4", "scan", "track", "acq_date", "acq_time", "satellite", "instrument",
        "confidence", "version", "bright_ti5", "frp", "daynight", "type"]


def det(lat, lng, date, time="1830", conf="n", frp=2.0, night="N", typ=0, ti4=320.0, ti5=295.0):
    return [lat, lng, ti4, 0.4, 0.4, date, time, "N", "VIIRS", conf, "2", ti5, frp, night, typ]


def write_csv(path, rows):
    with open(path, "w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(HEAD)
        w.writerows(rows)


class CellAndDayTest(unittest.TestCase):
    def test_cell_matches_the_api_radar_cell_rounding(self):
        # radar_cell rounds lat/0.005 half away from zero; 13.7525 is exactly on a boundary.
        self.assertEqual(hd.cell_index(13.7525), 2751)
        self.assertEqual(hd.cell_index(13.7524), 2750)

    def test_local_day_is_bangkok_date(self):
        # 18:30 UTC on 1 Jan is 01:30 on 2 Jan in Bangkok.
        d1 = hd.local_day_hour("2023-01-01", "1830")
        d2 = hd.local_day_hour("2023-01-02", "0100")
        self.assertEqual(d1[0], d2[0])
        self.assertAlmostEqual(d1[1], 1.5)

    def test_block_split_is_deterministic_and_covers_all_parts(self):
        parts = {hd.block_part(i, j, "s") for i in range(20) for j in range(20)}
        self.assertEqual(parts, {"train", "val", "test"})
        self.assertEqual(hd.block_part(3, 4, "s"), hd.block_part(3, 4, "s"))

    def test_split_rule_needs_matching_block_and_year(self):
        self.assertEqual(hd.split_for("train", 2022), "train")
        self.assertIsNone(hd.split_for("train", 2023))
        self.assertEqual(hd.split_for("val", 2023), "val")
        self.assertIsNone(hd.split_for("val", 2022))
        self.assertEqual(hd.split_for("test", 2025), "test")
        self.assertIsNone(hd.split_for("test", 2023))
        self.assertEqual(hd.split_for("val", 2024), "test_valblocks")
        self.assertIsNone(hd.split_for("train", 2024))


class HistoryFeaturesTest(unittest.TestCase):
    def index(self, rows):
        # rows: (ci, cj, day, frp, night, high)
        a = np.array(rows, dtype=float)
        return hd.HistoryIndex(a[:, 0].astype(int), a[:, 1].astype(int), a[:, 2].astype(int), a[:, 3],
                               a[:, 4].astype(bool), a[:, 5].astype(bool), np.full(len(a), 1.5))

    def test_future_and_old_detections_are_ignored(self):
        idx = self.index([(100, 200, 1000, 5, 1, 0),   # current day
                          (100, 200, 1001, 50, 1, 0),  # future: must not count
                          (100, 200, 905, 7, 0, 0),    # 95 days before: outside the window
                          (100, 200, 950, 3, 1, 1)])   # inside
        x, seq, n = idx.features(100, 200, 1000)
        f = dict(zip(hd.HISTORY_FEATURES, x))
        self.assertEqual(f["cur_n"], 1)
        self.assertEqual(f["own_days_90"], 1)
        self.assertEqual(f["own_days_since"], 50)
        self.assertEqual(f["own_frp_max_90"], 3)
        self.assertEqual(n, 2)  # one history day + current day
        self.assertEqual(seq[n - 1, hd.STEP_DYNAMIC.index("current")], 1.0)

    def test_neighbours_within_two_cells_count_and_farther_do_not(self):
        idx = self.index([(100, 200, 1000, 5, 1, 0), (102, 198, 990, 1, 1, 0), (103, 200, 990, 1, 1, 0),
                          (101, 200, 1000, 4, 0, 0)])
        x, _, _ = idx.features(100, 200, 1000)
        f = dict(zip(hd.HISTORY_FEATURES, x))
        self.assertEqual(f["nb_days_90"], 1)
        self.assertEqual(f["nb_cells_90"], 1)
        self.assertEqual(f["own_days_90"], 0)
        self.assertEqual(f["own_days_since"], hd.WINDOW + 1)
        self.assertEqual(f["nbr_today_n"], 1)

    def test_sequence_keeps_only_the_latest_days(self):
        rows = [(1, 1, 1000, 1, 1, 0)] + [(1, 1, 1000 - k, 1, 1, 0) for k in range(1, 60)]
        _, seq, n = self.index(rows).features(1, 1, 1000)
        self.assertEqual(n, hd.MAX_HISTORY + 1)
        offsets = seq[:n, hd.STEP_DYNAMIC.index("offset")]
        self.assertTrue(np.all(np.diff(offsets) < 0))  # oldest first, current day last
        self.assertAlmostEqual(offsets[0], hd.MAX_HISTORY / hd.WINDOW, places=5)


class FacilitiesTest(unittest.TestCase):
    def test_only_facilities_licensed_by_that_year_count(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "f.json.gz"
            with gzip.open(path, "wt", encoding="utf-8") as fh:
                json.dump({"facilities": [
                    {"lat": 13.0, "lng": 100.0, "type_code": "105", "licensed_year_be": 2560},  # 2017
                    {"lat": 13.5, "lng": 100.0, "type_code": "101", "licensed_year_be": 2540}]}, fh)
            fac = hd.Facilities(path)
            km, onehot, n5 = fac.nearest(np.array([13.0]), np.array([100.0]), np.array([2015]))
            self.assertAlmostEqual(km[0], 55.6, delta=1.0)
            self.assertEqual(list(onehot[0]), [1, 0, 0])
            km, onehot, n5 = fac.nearest(np.array([13.0]), np.array([100.0]), np.array([2020]))
            self.assertLess(km[0], 0.01)
            self.assertEqual(list(onehot[0]), [0, 1, 0])
            self.assertEqual(n5[0], 1)


class BuildTest(unittest.TestCase):
    def test_build_labels_cell_days_drops_mixed_and_low_confidence_and_records_sources(self):
        with tempfile.TemporaryDirectory() as tmp:
            firms = Path(tmp) / "firms"
            firms.mkdir()
            rows = [
                det(13.0, 100.0, "2012-01-20", typ=0),                 # history start
                det(13.5, 100.5, "2022-05-01", typ=2),                 # positive
                det(13.5, 100.5, "2022-05-02", typ=2),                 # positive
                det(14.0, 101.0, "2022-05-01", typ=0, night="D", time="0600"),  # negative
                det(14.5, 101.5, "2022-05-01", typ=0),                 # mixed cell-day
                det(14.5, 101.5, "2022-05-01", typ=2, time="1831"),
                det(15.0, 102.0, "2022-05-01", typ=2, conf="l"),       # low confidence: dropped
                det(16.0, 103.0, "2022-05-01", typ=3),                 # offshore: dropped
            ]
            write_csv(firms / "viirs-snpp_2012_Thailand.csv", rows[:1])
            write_csv(firms / "viirs-snpp_2022_Thailand.csv", rows[1:])
            fac = Path(tmp) / "fac.json.gz"
            with gzip.open(fac, "wt", encoding="utf-8") as fh:
                json.dump({"facilities": [{"lat": 13.5, "lng": 100.5, "type_code": "106", "licensed_year_be": 2550}]}, fh)
            out = Path(tmp) / "out"
            manifest = hd.build(firms, fac, out, seed="t", neg_ratio=None, part_of=lambda bi, bj: "train")
            data = np.load(out / "hotspot_dataset.npz")
            self.assertEqual(manifest["dropped"]["mixed_cell_days"], 1)
            self.assertEqual(manifest["dropped"]["low_confidence"], 1)
            self.assertEqual(manifest["dropped"]["offshore"], 1)
            self.assertEqual(len(manifest["sources"]), 2)
            self.assertTrue(all(len(s["sha256"]) == 64 for s in manifest["sources"]))
            self.assertEqual(sorted(data["y"].tolist()), [0, 1, 1])
            self.assertEqual(data["x_app"].shape[1], len(hd.APP_FEATURES))
            self.assertEqual(data["x_full"].shape[1], len(hd.FULL_FEATURES))
            self.assertEqual(data["seq"].shape[1:], (hd.MAX_HISTORY + 1, len(hd.STEP_FEATURES)))
            # the second positive day sees the first in its history
            pos = np.where(data["y"] == 1)[0]
            days = data["day"][pos]
            later = pos[np.argmax(days)]
            f = dict(zip(hd.APP_FEATURES, data["x_app"][later]))
            self.assertEqual(f["own_days_90"], 1)
            self.assertLess(f["fac_km"], 0.1)


class InferenceRowsTest(unittest.TestCase):
    def test_rows_from_the_api_give_the_same_sequence_as_the_index(self):
        rows = [{"lat": 13.5, "lng": 100.5, "acquired_at": "2024-03-01T18:30:00Z", "frp": 2.0, "night": True,
                 "confidence": "nominal"},
                {"lat": 13.501, "lng": 100.5, "acquired_at": "2024-02-20T18:30:00Z", "frp": 4.0, "night": True,
                 "confidence": "high"}]
        seq, n, anchor = hd.sequence_from_rows(rows, None)
        self.assertEqual(n, 2)
        self.assertEqual(seq.shape, (hd.MAX_HISTORY + 1, len(hd.STEP_FEATURES)))
        self.assertEqual(anchor["day"], hd.local_day_hour("2024-03-01", "1830")[0])

    def test_relative_export_rows_match_absolute_rows(self):
        base = [{"lat": 13.5, "lng": 100.5, "acquired_at": "2024-03-01T18:30:00Z", "frp": 2.0, "night": True,
                 "confidence": "nominal"},
                {"lat": 13.505, "lng": 100.5, "acquired_at": "2024-02-20T18:30:00Z", "frp": 4.0, "night": True,
                 "confidence": "high"}]
        rel = [{"cell_di": hd.cell_index(r["lat"]) - 2700, "cell_dj": hd.cell_index(r["lng"]) - 20100,
                "distance_m": 300.0, "facility_m": None, "facility_type": None, "facilities_5km": 0,
                **{k: r[k] for k in ("acquired_at", "frp", "night", "confidence")}} for r in base]
        a, na, _ = hd.sequence_from_rows(base, None)
        b, nb, _ = hd.sequence_from_rows(rel)
        self.assertEqual(na, nb)
        self.assertTrue(np.allclose(a, b))

    def test_rows_farther_than_1km_cannot_anchor(self):
        row = {"cell_di": 0, "cell_dj": 0, "acquired_at": "2024-03-01T18:30:00Z", "frp": 2.0, "night": True,
               "confidence": "nominal", "distance_m": 2500.0}
        self.assertEqual(hd.sequence_from_rows([row])[1], 0)

    def test_no_rows_means_no_sequence(self):
        self.assertEqual(hd.sequence_from_rows([], None)[1], 0)


if __name__ == "__main__":
    unittest.main()
