import unittest

from sentinel_change import candidate, choose_pair


def scene(name, when, grid="MGRS-47PQR"):
    return {"id": name, "properties": {"datetime": when, "grid:code": grid}}


class SentinelChange(unittest.TestCase):
    def test_pair_requires_same_tile_and_distinct_dates(self):
        before = scene("before", "2024-01-01T00:00:00Z")
        other = scene("other", "2024-01-20T00:00:00Z", "MGRS-47PQS")
        after = scene("after", "2024-01-25T00:00:00Z")
        self.assertEqual(choose_pair([before, other, after]), (before, after))
        with self.assertRaises(ValueError):
            choose_pair([before, other])

    def test_candidate_is_deterministic_and_no_change_is_not_risk_free(self):
        before = scene("before", "2024-01-01T00:00:00Z")
        after = scene("after", "2024-01-25T00:00:00Z")
        self.assertIsNone(candidate(before, after, 13.75, 101.35, 0.01, 0.9))
        first = candidate(before, after, 13.75, 101.35, 0.3, 0.9)
        self.assertEqual(first, candidate(before, after, 13.75, 101.35, 0.3, 0.9))
        self.assertEqual(first["strength"], 0.5)
        self.assertEqual(first["cloud_cover"], 0.1)
        with self.assertRaises(ValueError):
            candidate(before, after, 13.75, 101.35, float("nan"), 0.9)


if __name__ == "__main__":
    unittest.main()
