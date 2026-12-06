import unittest
from datetime import datetime, timedelta, timezone

from training import dataset, features, multimodal, timeparse


class GoTimestampTest(unittest.TestCase):
    def test_go_rfc3339nano_variants_parse(self):
        base = datetime(2026, 12, 6, 1, 52, 33, tzinfo=timezone.utc)
        cases = {
            "2026-12-06T01:52:33Z": base,
            "2026-12-06T01:52:33.5Z": base + timedelta(microseconds=500000),
            "2026-12-06T01:52:33.123456789Z": base + timedelta(microseconds=123456),
            "2026-12-06T08:52:33.12+07:00": base + timedelta(microseconds=120000),
            "2026-12-06 01:52:33.931123+00": base + timedelta(microseconds=931123),
        }
        for text, expected in cases.items():
            self.assertEqual(timeparse.parse(text), expected, text)

    def test_pipeline_helpers_accept_nanoseconds(self):
        text = "2026-12-06T01:52:33.123456789Z"
        self.assertEqual(multimodal.moment(text), dataset.moment(text))
        cutoff = datetime(2026, 12, 7, tzinfo=timezone.utc)
        f = features.at([{"kind": "hotspot", "occurred_at": text, "available_at": text, "distance_m": 10}], cutoff)
        self.assertEqual(f["hotspot_days_90"], 1)

    def test_missing_timezone_is_still_rejected_where_required(self):
        with self.assertRaises(ValueError):
            multimodal.moment("2026-12-06T01:52:33")


if __name__ == "__main__":
    unittest.main()
