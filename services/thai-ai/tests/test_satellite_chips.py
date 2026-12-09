import unittest

import numpy as np

from training import satellite_chips as sc


def mask(fill=0):
    return np.full((32, 32), fill, dtype=np.uint8)


class CutTest(unittest.TestCase):
    def test_five_chips_centre_first(self):
        w = np.arange(128 * 128).reshape(128, 128)
        chips = sc.cut(w)
        self.assertEqual(len(chips), 5)
        self.assertEqual(chips[0][0, 0], w[48, 48])
        self.assertEqual(chips[4][31, 31], w[127, 127])
        self.assertTrue(all(c.shape == (32, 32) for c in chips))

    def test_centre_of_corner_chip(self):
        lat, lng = sc.chip_centre(40.0, 10.0, (0, 0))
        self.assertAlmostEqual(lat, 40.006)
        self.assertAlmostEqual(lng, 9.994)


class LabelTest(unittest.TestCase):
    def valid(self):
        return np.ones((32, 32), dtype=bool)

    def test_fresh_burn_over_five_percent_is_positive(self):
        m = mask()
        m[:2, :26] = 2  # 52 px = 5.1%
        self.assertEqual(sc.label(m, self.valid(), "burn"), (1, None))

    def test_positive_from_unconfirmed_fire_is_null(self):
        m = mask()
        m[:8] = 2
        self.assertEqual(sc.label(m, self.valid(), "none"), (None, None))

    def test_clear_chip_is_negative(self):
        self.assertEqual(sc.label(mask(), self.valid(), "burn"), (0, None))

    def test_small_burn_share_is_null(self):
        m = mask()
        m[0, :10] = 2
        self.assertEqual(sc.label(m, self.valid(), "burn"), (None, None))

    def test_older_scar_makes_label_null(self):
        m = mask()
        m[5, 5] = 7
        self.assertEqual(sc.label(m, self.valid(), "burn"), (None, None))

    def test_cloudy_chip_is_dropped(self):
        m = mask()
        m[:10] = 4
        self.assertEqual(sc.label(m, self.valid(), "burn"), (None, "insufficient clear overlap"))

    def test_scl_invalid_pixels_count_against_overlap(self):
        v = self.valid()
        v[:10] = False
        self.assertEqual(sc.label(mask(), v, "burn")[1], "insufficient clear overlap")


class StackTest(unittest.TestCase):
    def test_layout_and_scale(self):
        b = np.full((32, 32), 5000, dtype=np.uint16)
        v = np.ones((32, 32), dtype=bool)
        v[0, 0] = False
        x = sc.stack(b, b, b, b, v)
        self.assertEqual(x.shape, (5, 32, 32))
        self.assertEqual(x.dtype, np.float32)
        self.assertAlmostEqual(float(x[0, 1, 1]), 0.5)
        self.assertEqual(float(x[0, 0, 0]), 0.0)
        self.assertEqual(float(x[4, 0, 0]), 0.0)


def scene(sid, dt, code, cloud=5):
    return {"id": sid, "properties": {"datetime": dt, "grid:code": code, "eo:cloud_cover": cloud},
            "assets": {k: {"href": f"https://sentinel-cogs.s3.us-west-2.amazonaws.com/{sid}/{k}.tif"}
                       for k in ("nir08", "swir22", "scl")}}


class MatchTest(unittest.TestCase):
    def test_codes_from_product_ids(self):
        pid = ("S2A_MSIL1C_20220322T101711_N0510_R065_T32TNR_20240526T031803.SAFE;"
               "S2A_MSIL1C_20220322T101711_N0510_R065_T32TPR_20240526T031803.SAFE")
        self.assertEqual(sc.mgrs_codes(pid), {"MGRS-32TNR", "MGRS-32TPR"})

    def test_after_is_same_day_same_tile(self):
        s = [scene("a", "2022-03-21T10:20:00Z", "MGRS-32TNR"), scene("b", "2022-03-22T10:20:00Z", "MGRS-32TNR"),
             scene("c", "2022-03-22T10:20:00Z", "MGRS-33TUL")]
        self.assertEqual(sc.pick_after(s, {"MGRS-32TNR"}, "2022-03-22T10:28:13")["id"], "b")
        self.assertIsNone(sc.pick_after(s, {"MGRS-31TFJ"}, "2022-03-22T10:28:13"))

    def test_before_is_latest_usable_within_60_days_on_same_grid(self):
        s = [scene("old", "2021-11-01T10:00:00Z", "MGRS-32TNR"),
             scene("ok", "2022-01-10T10:00:00Z", "MGRS-32TNR"),
             scene("cloudy", "2022-01-20T10:00:00Z", "MGRS-32TNR", cloud=80),
             scene("other", "2022-01-21T10:00:00Z", "MGRS-32TPR"),
             scene("fireday", "2022-01-24T10:00:00Z", "MGRS-32TNR")]
        self.assertEqual(sc.pick_before(s, "MGRS-32TNR", "2022-01-24")["id"], "ok")

    def test_no_before_scene_gives_none(self):
        self.assertIsNone(sc.pick_before([], "MGRS-32TNR", "2022-01-24"))


class TileChipsTest(unittest.TestCase):
    ROW = {"tile_id": "effis_1/2022-03-22T10-28-13", "lat": "45.79", "lon": "10.36",
           "scene_time": "2022-03-22T10:28:13", "fire_date": "2022-01-24", "fire_dnbr_flag": "burn",
           "product_id": "S2A_MSIL1C_20220322T101711_N0510_R065_T32TNR_20240526T031803.SAFE",
           "mask_path": "acquisitions/effis_1/x_mask.tif", "group": "7", "split": "train"}

    def search(self, lat, lng, start, end):
        return [scene("before", "2022-01-10T10:00:00Z", "MGRS-32TNR"),
                scene("after", "2022-03-22T10:20:00Z", "MGRS-32TNR")]

    def reader(self, src, lat, lng, nearest):
        if str(src).endswith("_mask.tif"):
            m = np.zeros((128, 128), dtype=np.uint8)
            m[48:80, 48:80] = 2       # centre chip fully burnt
            m[0:32, 0:32] = 4         # first corner hidden by cloud
            return m
        if str(src).endswith("scl.tif"):
            return np.full((128, 128), 4, dtype=np.uint8)
        return np.full((128, 128), 3000, dtype=np.uint16)

    def test_labels_and_drops(self):
        chips, dropped = sc.tile_chips(self.ROW, "/data/b2s", search=self.search, reader=self.reader)
        self.assertEqual([c["label"] for c in chips], [1, 0, 0, 0])
        self.assertEqual(dropped, [{"id": "burn2scar:effis_1/2022-03-22T10-28-13#0-0",
                                    "reason": "insufficient clear overlap"}])
        self.assertEqual(chips[0]["before_id"], "before")
        self.assertEqual(chips[0]["chip"].shape, (5, 32, 32))

    def test_missing_before_drops_the_tile(self):
        only_after = lambda *a: [scene("after", "2022-03-22T10:20:00Z", "MGRS-32TNR")]
        chips, dropped = sc.tile_chips(self.ROW, "/data/b2s", search=only_after, reader=self.reader)
        self.assertEqual(chips, [])
        self.assertEqual(dropped, [{"id": "burn2scar:effis_1/2022-03-22T10-28-13", "reason": "no real before scene"}])


class ReadWindowTest(unittest.TestCase):
    def test_reads_a_local_geotiff_window_at_128_px(self):
        import tempfile
        from pathlib import Path

        import rasterio
        from rasterio.transform import from_origin

        path = Path(tempfile.mkdtemp()) / "mask.tif"
        data = np.zeros((256, 256), dtype=np.uint8)
        data[:, 128:] = 2
        with rasterio.open(path, "w", driver="GTiff", width=256, height=256, count=1, dtype="uint8",
                           crs="EPSG:4326", transform=from_origin(9.98, 40.02, 0.04 / 256, 0.04 / 256)) as dst:
            dst.write(data, 1)
        w = sc.read_window(path, 40.0, 10.0, True)
        self.assertEqual(w.shape, (128, 128))
        self.assertEqual(int(w[64, 10]), 0)
        self.assertEqual(int(w[64, 120]), 2)

    def test_refuses_other_hosts(self):
        with self.assertRaises(ValueError):
            sc.read_window("https://example.org/x.tif", 40.0, 10.0, False)


if __name__ == "__main__":
    unittest.main()
