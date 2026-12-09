import csv
import tempfile
import unittest
from pathlib import Path

import numpy as np

from training import data_policy, merge_sources


def write(path, data=b"x"):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return path


def source(adapter, license="CC0-1.0"):
    return {"adapter": adapter, "url": "https://example.org/data", "version": "v1", "license": license}


class BuildTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())

    def items(self, n, labels, split=None, prefix="a", groups=None):
        out = []
        for i in range(n):
            p = write(self.root / prefix / f"{i}.jpg", f"{prefix}{i}".encode())
            out.append({"path": p, "rel": f"{prefix}/{i}.jpg", "labels": dict(labels),
                        "group": (groups or (lambda j: f"g{j}"))(i), "split": split})
        return out

    def test_unannotated_classes_are_null_not_zero(self):
        rows, _ = merge_sources.build([("s", "x")], {"s": source(lambda root: self.items(10, {"smoke": 1, "fire": 0}))})
        for r in rows:
            self.assertEqual(r["labels"]["smoke"], 1)
            self.assertEqual(r["labels"]["fire"], 0)
            self.assertIsNone(r["labels"]["waste_pile"])
            self.assertEqual(r["label_source"], {"smoke": "human", "fire": "human"})
            self.assertTrue(r["group"].startswith("s:"))
            self.assertEqual(len(r["sha256"]), 64)

    def test_unapproved_licence_is_refused(self):
        with self.assertRaisesRegex(ValueError, "not approved"):
            merge_sources.build([("s", "x")], {"s": source(lambda root: self.items(3, {"smoke": 1}), "CC-BY-NC-4.0")})

    def test_unknown_class_is_refused(self):
        with self.assertRaisesRegex(ValueError, "unknown class"):
            merge_sources.build([("s", "x")], {"s": source(lambda root: self.items(3, {"cat": 1}))})

    def test_rows_without_any_label_are_dropped_with_a_reason(self):
        rows, dropped = merge_sources.build([("s", "x")], {"s": source(
            lambda root: self.items(10, {"smoke": 1}) + self.items(1, {"waste_pile": None}, prefix="b"))})
        self.assertEqual(len(rows), 10)
        self.assertEqual(dropped, [{"id": "s:b/0.jpg", "reason": "no documented label"}])

    def test_unsplit_groups_get_val_and_test_and_never_share_a_split(self):
        rows, _ = merge_sources.build([("s", "x")], {"s": source(lambda root: self.items(40, {"smoke": 1},
                                                                                       groups=lambda j: f"g{j // 2}"))})
        splits = {}
        for r in rows:
            splits.setdefault(r["group"], set()).add(r["split"])
        self.assertTrue(all(len(v) == 1 for v in splits.values()))
        self.assertEqual({r["split"] for r in rows}, {"train", "val", "test"})
        self.assertEqual(sum(1 for v in splits.values() if v == {"val"}), 2)  # round(20 groups * 0.1)

    def test_official_test_split_is_kept_and_only_val_is_carved(self):
        def adapter(root):
            return self.items(20, {"smoke": 1}) + self.items(3, {"smoke": 0}, split="test", prefix="t",
                                                              groups=lambda j: f"t{j}")
        rows, _ = merge_sources.build([("s", "x")], {"s": source(adapter)})
        self.assertEqual(sum(1 for r in rows if r["split"] == "test"), 3)
        self.assertTrue(all(r["id"].startswith("s:t/") for r in rows if r["split"] == "test"))
        self.assertEqual(sum(1 for r in rows if r["split"] == "val"), 2)

    def test_duplicates_keep_the_later_split_copy(self):
        def adapter(root):
            a = write(self.root / "dup" / "train.jpg", b"same")
            b = write(self.root / "dup" / "test.jpg", b"same")
            rest = self.items(10, {"smoke": 1})
            return rest + [{"path": a, "rel": "dup/train.jpg", "labels": {"smoke": 1}, "group": "d1", "split": "train"},
                           {"path": b, "rel": "dup/test.jpg", "labels": {"smoke": 1}, "group": "d2", "split": "test"}]
        rows, dropped = merge_sources.build([("s", "x")], {"s": source(adapter)})
        ids = {r["id"] for r in rows}
        self.assertIn("s:dup/test.jpg", ids)
        self.assertNotIn("s:dup/train.jpg", ids)
        self.assertIn({"id": "s:dup/train.jpg", "reason": "duplicate of s:dup/test.jpg"}, dropped)

    def test_a_group_in_two_official_splits_is_refused(self):
        def adapter(root):
            return (self.items(2, {"smoke": 1}, split="train", groups=lambda j: "same")
                    + self.items(2, {"smoke": 1}, split="test", prefix="t", groups=lambda j: "same"))
        with self.assertRaisesRegex(ValueError, "more than one split"):
            merge_sources.build([("s", "x")], {"s": source(adapter)})

    def test_unknown_source_is_refused(self):
        with self.assertRaisesRegex(ValueError, "unknown source"):
            merge_sources.build([("nope", "x")], {})


import json

import numpy as np
from PIL import Image


def image(path, color=(200, 50, 50), size=(16, 16)):
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, color).save(path)
    return path


class AdapterTest(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())

    def test_dfire_reads_yolo_labels_and_skips_third_party_files(self):
        image(self.root / "train/images/WEB00001.jpg")
        (self.root / "train/labels").mkdir(parents=True)
        (self.root / "train/labels/WEB00001.txt").write_text("1 0.5 0.5 0.1 0.1\n", encoding="utf-8")
        image(self.root / "train/images/PublicDataset00001.jpg")
        image(self.root / "test/images/AoF00007.jpg")
        (self.root / "test/labels").mkdir(parents=True)
        items = {i["rel"]: i for i in merge_sources.dfire(self.root)}
        self.assertEqual(set(items), {"train/WEB00001.jpg", "test/AoF00007.jpg"})
        self.assertEqual(items["train/WEB00001.jpg"]["labels"], {"smoke": 0, "fire": 1})
        self.assertIsNone(items["train/WEB00001.jpg"]["split"])
        self.assertEqual(items["test/AoF00007.jpg"]["labels"], {"smoke": 0, "fire": 0})
        self.assertEqual(items["test/AoF00007.jpg"]["split"], "test")
        self.assertEqual(items["test/AoF00007.jpg"]["group"], "test:AoF:0")

    def test_malawi_thresholds(self):
        for name, waste_pixels in (("a_tile_0.tif", 0), ("a_tile_1.tif", 1), ("b_tile_0.tif", 20)):
            image(self.root / "images" / name)
            mask = np.zeros((10, 10), dtype=np.uint8)
            mask.flat[:waste_pixels] = 1
            (self.root / "masks_bin").mkdir(exist_ok=True)
            Image.fromarray(mask).save(self.root / "masks_bin" / name)
        items = {i["rel"]: i for i in merge_sources.malawi_waste(self.root)}
        self.assertEqual(items["images/a_tile_0.tif"]["labels"], {"waste_pile": 0})
        self.assertEqual(items["images/a_tile_1.tif"]["labels"], {"waste_pile": None})  # 1%: between 0 and 2%
        self.assertEqual(items["images/b_tile_0.tif"]["labels"], {"waste_pile": 1})
        self.assertEqual(items["images/a_tile_0.tif"]["group"], "a")

    def test_malawi_needs_paired_masks(self):
        image(self.root / "images/a_tile_0.tif")
        with self.assertRaisesRegex(ValueError, "mask missing"):
            list(merge_sources.malawi_waste(self.root))

    def coco(self, folder, categories, images, annotations):
        (self.root / folder).mkdir(parents=True, exist_ok=True)
        for img in images:
            image(self.root / folder / img["file_name"])
        (self.root / folder / "annotations_coco.json").write_text(json.dumps(
            {"categories": categories, "images": images, "annotations": annotations}), encoding="utf-8")

    def test_dumpsites_boxes_are_positives_and_unboxed_images_get_no_label(self):
        cats = [{"id": 1, "name": "waste"}]
        self.coco("train", cats, [{"id": 1, "file_name": "DJI_0824_9_113_BR.jpg"},
                                  {"id": 2, "file_name": "DJI_0824_10_114_TC.jpg"}],
                  [{"image_id": 1, "category_id": 1, "bbox": [1, 1, 4, 4]}])
        self.coco("valid", cats, [{"id": 1, "file_name": "DJI_0900_1_1_BR.jpg"}],
                  [{"image_id": 1, "category_id": 1, "bbox": [1, 1, 4, 4]}])
        items = {i["rel"]: i for i in merge_sources.dumpsites_drone(self.root)}
        self.assertEqual(items["train/DJI_0824_9_113_BR.jpg"]["labels"], {"waste_pile": 1})
        self.assertEqual(items["train/DJI_0824_10_114_TC.jpg"]["labels"], {"waste_pile": None})
        self.assertEqual(items["train/DJI_0824_9_113_BR.jpg"]["group"], "train:DJI_0824")
        self.assertEqual(items["valid/DJI_0900_1_1_BR.jpg"]["split"], "val")

    def test_dumpsites_without_a_waste_category_is_refused(self):
        self.coco("train", [{"id": 1, "name": "trash"}], [{"id": 1, "file_name": "DJI_0001_1_1_BR.jpg"}], [])
        with self.assertRaisesRegex(ValueError, "no 'waste' category"):
            list(merge_sources.dumpsites_drone(self.root))

    def test_dumpsites_without_annotation_files_is_refused(self):
        with self.assertRaisesRegex(ValueError, "annotations_coco.json"):
            list(merge_sources.dumpsites_drone(self.root))

    def test_registered_sources_have_approved_licences(self):
        self.assertEqual(set(merge_sources.SOURCES), {"dfire", "malawi_waste", "dumpsites_drone"})
        self.assertEqual(merge_sources.SOURCES["dfire"]["license"], "CC0-1.0")
        self.assertEqual(merge_sources.SOURCES["malawi_waste"]["license"], "CC-BY-4.0")
        self.assertEqual(merge_sources.SOURCES["dumpsites_drone"]["license"], "CC-BY-4.0")




def b2s_index(folder, rows):
    folder.mkdir(parents=True, exist_ok=True)
    keys = ["tile_id", "lat", "lon", "scene_time", "fire_date", "fire_dnbr_flag", "product_id", "mask_path",
            "group", "split", "window", "scene_rule_pass"]
    with open(folder / "index.csv", "w", newline="") as fh:
        w = csv.DictWriter(fh, keys)
        w.writeheader()
        for r in rows:
            w.writerow({k: r.get(k, "") for k in keys})


def tile(tid, split, group, window="fresh", passed="True"):
    return {"tile_id": tid, "lat": "40", "lon": "10", "scene_time": "2022-03-22T10:00:00", "fire_date": "2022-02-01",
            "fire_dnbr_flag": "burn", "product_id": "x_T32TNR_y", "mask_path": "m.tif", "group": group,
            "split": split, "window": window, "scene_rule_pass": passed}


def fake_chips(labels):
    def f(row, root):
        return ([{"chip": np.full((5, 32, 32), i / 10 + len(row["tile_id"]) / 100, dtype=np.float32), "label": v,
                  "origin": (i, i), "after_id": "A", "before_id": "B"} for i, v in enumerate(labels)],
                [{"id": f"burn2scar:{row['tile_id']}#x", "reason": "insufficient clear overlap"}])
    return f


class SatelliteMergeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        b2s_index(self.tmp / "b2s", [tile("t1", "train", "1"), tile("t22", "val", "2"), tile("t333", "test", "3"),
                                     tile("old", "train", "4", window="old"), tile("fail", "train", "5", passed="False")])

    def build(self, labels=(1, 0, None)):
        return merge_sources.build_satellite(self.tmp / "b2s", self.tmp / "chips", tile_chips=fake_chips(labels),
                                             workers=1)

    def test_only_fresh_tiles_that_passed_are_used(self):
        rows, _ = self.build()
        self.assertEqual({r["id"].split("#")[0] for r in rows},
                         {"burn2scar:t1", "burn2scar:t22", "burn2scar:t333"})

    def test_official_split_and_group_are_kept(self):
        rows, _ = self.build()
        self.assertEqual({r["split"] for r in rows if r["id"].startswith("burn2scar:t22")}, {"val"})
        self.assertTrue(all(r["group"].startswith("burn2scar:") for r in rows))

    def test_null_is_kept_in_train_and_dropped_in_val_test(self):
        rows, dropped = self.build()
        nulls = [r for r in rows if r["labels"]["visible_change"] is None]
        self.assertEqual({r["split"] for r in nulls}, {"train"})
        self.assertEqual(nulls[0]["label_source"], {})
        self.assertEqual(sum(d["reason"] == "no documented label" for d in dropped), 2)
        self.assertEqual(sum(d["reason"] == "insufficient clear overlap" for d in dropped), 3)

    def test_chip_files_are_hashed_and_licences_approved(self):
        rows, _ = self.build()
        for r in rows:
            self.assertEqual(merge_sources.sha256(r["path"]), r["sha256"])
            self.assertEqual(np.load(r["path"]).shape, (5, 32, 32))
            self.assertIn(r["license"], data_policy.OPEN_LICENSES)
            self.assertIn(r["imagery_license"], data_policy.OPEN_LICENSES)

    def test_max_tiles_keeps_every_split(self):
        rows = [tile(f"t{i}", s, str(i)) for i, s in enumerate(["train"] * 60 + ["val"] * 20 + ["test"] * 20)]
        picked = merge_sources.pick_tiles(rows, 10, seed=1)
        self.assertEqual(len(picked), 10)
        self.assertEqual({r["split"] for r in picked}, {"train", "val", "test"})


if __name__ == "__main__":
    unittest.main()
