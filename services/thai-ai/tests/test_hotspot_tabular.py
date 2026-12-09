import unittest

import numpy as np

from training import hotspot_tabular as ht, metrics


class TabularTest(unittest.TestCase):
    def test_exported_trees_match_sklearn_including_missing_values(self):
        rng = np.random.default_rng(0)
        x = rng.normal(size=(600, 4))
        y = (x[:, 0] + 0.5 * x[:, 1] + rng.normal(scale=0.5, size=600) > 0).astype(int)
        x[::7, 2] = np.nan
        clf = ht.fit(x, y, {"learning_rate": 0.1, "max_leaf_nodes": 15, "l2_regularization": 0.0}, 0)
        trees = ht.export_trees(clf)
        self.assertTrue(np.allclose(ht.predict_proba(trees, x), clf.predict_proba(x)[:, 1], atol=1e-9))

    def test_numpy_average_precision_equals_metrics_auprc(self):
        rng = np.random.default_rng(1)
        p = rng.random(300).round(2)  # ties on purpose
        y = (rng.random(300) < 0.2).astype(int)
        self.assertAlmostEqual(ht.average_precision(p, y), metrics.auprc(p.tolist(), y.tolist()), places=12)

    def test_best_threshold_maximises_f1(self):
        p = np.array([0.9, 0.8, 0.7, 0.2, 0.1])
        y = np.array([1, 1, 0, 1, 0])
        t = ht.best_threshold(p, y)
        self.assertEqual(t, 0.2)  # tp=3, fp=1: F1 0.857 beats 0.8 at t=0.8
        self.assertAlmostEqual(ht.at_threshold(p, y, t)["recall"], 1.0)

    def test_evaluate_reports_both_thresholds_and_a_ci(self):
        rng = np.random.default_rng(2)
        y = (rng.random(400) < 0.1).astype(int)
        p = np.clip(y * 0.5 + rng.random(400) * 0.5, 0, 1)
        out = ht.evaluate(p, y, 0.6)
        self.assertIn("at_0.5", out)
        self.assertEqual(out["at_val_threshold"]["threshold"], 0.6)
        lo, hi = out["auprc_ci95"]
        self.assertLessEqual(lo, out["auprc"] + 1e-9)
        self.assertGreaterEqual(hi, out["auprc"] - 0.2)


if __name__ == "__main__":
    unittest.main()
