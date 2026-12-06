import unittest

from training import predict_satellite


class SatelliteSelectionTest(unittest.TestCase):
    def test_pre_case_site_held_out_signal(self):
        report = {"export_sha256": "x", "model": "sentinel-pair-cnn-v1",
                  "split": {"train": ["s1"], "val": ["s2"]}}
        sources = [{"signal_id": sid, "site": site, "source_ref": ref, "quality": "usable",
                    "label_version": "1", "observed_at": "2025-01-01T00:00:00Z"}
                   for sid, site, ref in (("s1", "train", "r1"), ("s2", "train", "r2"),
                                          ("s3", "held", "r3"))]
        manifest = {"fusion_split": {"train": ["c1"], "val": ["c2"], "test": []}}
        cases = [{"report_code": "c1", "site": "train", "case_opened_at": "2025-01-03T00:00:00Z",
                  "satellite_signal_times": {"r1": "2025-01-02T00:00:00Z"}},
                 {"report_code": "c2", "site": "held", "case_opened_at": "2025-01-03T00:00:00Z",
                  "satellite_signal_times": {"r3": "2025-01-02T00:00:00Z"}}]
        sites, selected = predict_satellite.select(report, sources, manifest, cases, "x")
        self.assertEqual(sites, ["train"])
        self.assertEqual([(x[0]["report_code"], x[2], x[4]) for x in selected],
                         [("c2", "r3", "held_out")])
        cases[1]["satellite_signal_times"]["r3"] = "2025-01-04T00:00:00Z"
        self.assertEqual(predict_satellite.select(report, sources, manifest, cases, "x")[1], [])


if __name__ == "__main__":
    unittest.main()
