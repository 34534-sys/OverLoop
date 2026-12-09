import json
import unittest
from datetime import datetime, timedelta, timezone

from training import labels, dataset, features, metrics, train_image

T0 = datetime(2026, 11, 1, tzinfo=timezone.utc)


def rec(i, site, days, outcome="unknown", visible=("smoke",), province="ฉะเชิงเทรา", consent=True):
    return {
        "report_code": f"RP-{i:04d}", "site": site, "province": province, "created_at": (T0 + timedelta(days=days)).isoformat(),
        "training_consent": consent, "photos": [{"n": 1, "sha256": f"{i:064x}"}],
        "annotation": {"label_version": labels.LABEL_VERSION, "visible": list(visible), "quality": "usable"},
        "outcome": outcome,
    }


class Labels(unittest.TestCase):
    def test_visible_and_outcome_are_separate_vocabularies(self):
        self.assertIn("smoke", labels.VISIBLE)
        self.assertNotIn("confirmed", labels.VISIBLE)
        self.assertIn("unknown", labels.OUTCOMES)

    def test_validate_annotation(self):
        labels.validate({"label_version": labels.LABEL_VERSION, "visible": ["smoke", "fire"], "quality": "usable"})
        for bad in [{"label_version": "0", "visible": [], "quality": "usable"},
                    {"label_version": labels.LABEL_VERSION, "visible": ["ufo"], "quality": "usable"},
                    {"label_version": labels.LABEL_VERSION, "visible": ["unclear", "smoke"], "quality": "usable"},
                    {"label_version": labels.LABEL_VERSION, "visible": [], "quality": "great"}]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                labels.validate(bad)

    def test_not_found_is_not_a_negative(self):
        # A not_found inspection says nothing about what the photo shows.
        self.assertIsNone(labels.incident_target("not_found"))
        self.assertIsNone(labels.incident_target("unknown"))
        self.assertEqual(labels.incident_target("confirmed"), 1)

    def test_risk_levels_map_scores_to_five_bands(self):
        self.assertEqual([labels.risk_level(s) for s in (0, 19, 20, 45, 69, 70, 90)], [0, 0, 1, 2, 2, 3, 4])


class Dataset(unittest.TestCase):
    def test_only_consented_usable_records(self):
        rs = [rec(1, "a", 1), rec(2, "b", 2, consent=False), rec(3, "c", 3)]
        rs[2]["annotation"]["quality"] = "unusable"
        self.assertEqual([r["report_code"] for r in dataset.usable(rs)], ["RP-0001"])

    def test_split_keeps_sites_apart_and_newest_time_for_test(self):
        rs = [rec(i, f"site{i % 7}", i) for i in range(60)]
        sp = dataset.split(rs, test_days=10, val_fraction=0.25, seed=3)
        sites = {k: {r["site"] for r in v} for k, v in sp.items()}
        self.assertFalse(sites["train"] & sites["val"])
        self.assertFalse((sites["train"] | sites["val"]) & sites["test"])
        newest = max(datetime.fromisoformat(r["created_at"]) for r in rs)
        for r in sp["test"]:
            self.assertGreaterEqual(datetime.fromisoformat(r["created_at"]), newest - timedelta(days=10))
        self.assertEqual(sum(len(v) for v in sp.values()) + len(sp.get("dropped", [])), len(rs) + len(sp.get("dropped", [])))

    def test_duplicate_photos_never_cross_splits(self):
        rs = [rec(i, f"s{i}", i) for i in range(30)]
        rs[29]["photos"][0]["sha256"] = rs[0]["photos"][0]["sha256"]  # same photo sent twice
        sp = dataset.split(rs, test_days=5, val_fraction=0.2, seed=1)
        where = {r["report_code"]: k for k, v in sp.items() for r in v}
        self.assertEqual(where.get("RP-0029"), "test")
        self.assertEqual(where.get("RP-0000"), "dropped")
        self.assertFalse({r["site"] for r in sp["train"]} & {r["site"] for r in sp["test"]})


class Features(unittest.TestCase):
    def test_only_signals_before_the_cutoff_are_used(self):
        cutoff = T0 + timedelta(days=10)
        sigs = [{"kind": "hotspot", "occurred_at": (T0 + timedelta(days=d)).isoformat(), "strength": 1, "night": True, "distance_m": 300}
                for d in (1, 5, 12)]
        f = features.at(sigs, cutoff)
        self.assertEqual(f["hotspot_days_90"], 2)
        self.assertEqual(f["hotspot_night_days_90"], 2)
        self.assertEqual(f["hotspot_min_distance_m"], 300)

    def test_one_event_seen_twice_counts_once(self):
        cutoff = T0 + timedelta(days=10)
        same = {"kind": "report", "occurred_at": (T0 + timedelta(days=2)).isoformat(), "strength": 0.6, "source_ref": "r1"}
        self.assertEqual(features.at([same, dict(same)], cutoff)["report_count_90"], 1)

    def test_old_lot_kinds_in_an_export_are_ignored(self):
        cutoff = T0 + timedelta(days=10)
        at = (T0 + timedelta(days=2)).isoformat()
        old = [{"kind": k, "occurred_at": at, "strength": 0.9, "source_ref": k} for k in ("weight_gap", "stuck_lot", "license_mismatch")]
        f = features.at(old + [{"kind": "report", "occurred_at": at, "strength": 0.6, "source_ref": "r1"}], cutoff)
        self.assertEqual(f["report_count_90"], 1)
        self.assertFalse(any(k.startswith(("weight_gap", "stuck_lot", "license_mismatch")) for k in f))
        self.assertEqual(set(f), set(features.at([], cutoff)))


class Metrics(unittest.TestCase):
    def test_image_metrics_keep_unobserved_class_unknown(self):
        report = train_image.per_class_metrics([2, 0], [1, 0], [1, 0], ["smoke", "fire"])
        self.assertAlmostEqual(report["smoke"]["f1"], 2 / 3)
        self.assertIsNone(report["fire"]["precision"])
        self.assertIsNone(report["fire"]["f1"])

    def test_precision_recall_at_k(self):
        ranked = [1, 0, 1, 0, 0, 1]
        self.assertAlmostEqual(metrics.precision_at_k(ranked, 2), 0.5)
        self.assertAlmostEqual(metrics.recall_at_k(ranked, 3), 2 / 3)

    def test_expected_calibration_error(self):
        self.assertAlmostEqual(metrics.ece([0.9, 0.9, 0.1, 0.1], [1, 1, 0, 0], bins=5), 0.1)

    def test_report_states_when_there_is_too_little_data(self):
        out = metrics.evaluate_ranking([], min_positives=20)
        self.assertFalse(out["enough_data"])
        self.assertIn("ข้อมูล", out["note"])


if __name__ == "__main__":
    unittest.main()
