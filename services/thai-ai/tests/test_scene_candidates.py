import json
import tempfile
import unittest
from pathlib import Path

from training import scene_candidates


def scene(day, tile="47PQR", cloud=5, sid=None):
    return {"id": sid or f"S2A_{tile}_{day.replace('-', '')}", "assets": {"nir08": {}, "swir22": {}, "scl": {}},
            "properties": {"datetime": f"{day}T03:30:00Z", "grid:code": tile, "eo:cloud_cover": cloud}}


class BracketTest(unittest.TestCase):
    def test_pair_brackets_the_event_on_one_tile(self):
        scenes = [scene("2026-01-01"), scene("2026-01-20"), scene("2026-02-04"), scene("2026-02-20"),
                  scene("2026-02-06", tile="47PQS")]
        before, after = scene_candidates.bracket(scenes, "2026-02-01")
        self.assertEqual(before["properties"]["datetime"][:10], "2026-01-20")
        self.assertEqual(after["properties"]["datetime"][:10], "2026-02-04")

    def test_no_pair_when_nothing_after_the_event(self):
        self.assertIsNone(scene_candidates.bracket([scene("2026-01-01"), scene("2026-01-20")], "2026-02-01"))

    def test_cloudy_or_incomplete_scenes_are_ignored(self):
        bad = scene("2026-02-03", cloud=80)
        no_scl = scene("2026-02-02")
        del no_scl["assets"]["scl"]
        scenes = [scene("2026-01-20"), bad, no_scl, scene("2026-02-10")]
        before, after = scene_candidates.bracket(scenes, "2026-02-01")
        self.assertEqual(after["properties"]["datetime"][:10], "2026-02-10")


class CandidateFileTest(unittest.TestCase):
    def write(self, rows):
        tmp = tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8")
        tmp.write("site_id,lat,lng,event_date,source_kind,source_url\n")
        for r in rows:
            tmp.write(",".join(r) + "\n")
        tmp.close()
        return Path(tmp.name)

    def test_rows_need_provenance_and_thai_coordinates(self):
        ok = ["S1", "13.70", "101.20", "2026-02-01", "diw_document", "https://e-report.diw.go.th/x.pdf"]
        for broken, why in ((["S2", "13.7", "101.2", "2026-02-01", "diw_document", ""], "source_url"),
                            (["S3", "40.0", "101.2", "2026-02-01", "diw_document", "https://x"], "Thailand"),
                            (["S4", "13.7", "101.2", "2026-02-01", "rumour", "https://x"], "source_kind"),
                            (["S5", "13.7", "101.2", "01/02/2026", "officer", "https://x"], "event_date")):
            with self.assertRaisesRegex(ValueError, why):
                scene_candidates.load(self.write([ok, broken]))
        self.assertEqual(len(scene_candidates.load(self.write([ok]))), 1)

    def test_queue_rows_carry_provenance_and_never_claim_a_finding(self):
        rows = scene_candidates.load(self.write([["S1", "13.70", "101.20", "2026-02-01", "gistda_burnt_area",
                                                   "https://opendata.gistda.or.th/x"]]))
        fake = lambda lat, lng, start, end: [scene("2026-01-25"), scene("2026-02-09")]
        queue, skipped = scene_candidates.build(rows, fake)
        self.assertEqual(skipped, [])
        q = queue[0]
        self.assertEqual((q["before_id"], q["after_id"]), ("S2A_47PQR_20260125", "S2A_47PQR_20260209"))
        self.assertEqual(q["source_url"], "https://opendata.gistda.or.th/x")
        self.assertEqual(q["status"], "needs_human_label")
        self.assertIn("sentinel_change.py --lat 13.7 --lng 101.2", q["next_step"])
        self.assertNotIn("confirmed", json.dumps(q))

    def test_sites_without_a_usable_pair_are_reported(self):
        rows = scene_candidates.load(self.write([["S1", "13.70", "101.20", "2026-02-01", "officer", "https://x"]]))
        queue, skipped = scene_candidates.build(rows, lambda *a: [])
        self.assertEqual(queue, [])
        self.assertEqual(skipped[0]["site_id"], "S1")


if __name__ == "__main__":
    unittest.main()
