import tempfile
import unittest
from pathlib import Path

import numpy as np
import torch

from training import merged_satellite_model as msm, mm_model, satellite_net


def rows(tmp, n, label):
    out = []
    for i in range(n):
        p = Path(tmp) / f"{label}_{i}.npy"
        x = np.zeros((5, 32, 32), dtype=np.float32)
        x[2:4] = 0.8 if label else 0.1
        x[4] = 1
        np.save(p, x)
        out.append({"path": str(p), "labels": {"visible_change": label},
                    "label_source": {"visible_change": "human"}})
    return out


class SatelliteStudentTest(unittest.TestCase):
    def test_fit_learns_separable_chips_and_predicts_probabilities(self):
        tmp = tempfile.mkdtemp()
        train = rows(tmp, 16, 1) + rows(tmp, 16, 0)
        model, history = msm.fit(train, train[:4] + train[-4:], epochs=15, seed=0)
        probs = msm.predict(model, train[:2] + train[-2:])
        self.assertEqual(len(history), 15)
        self.assertGreater(min(p[0] for p in probs[:2]), max(p[0] for p in probs[2:]))

    def test_null_and_excluded_pseudo_targets_are_nan(self):
        r = {"labels": {"visible_change": 1}, "label_source": {"visible_change": "pseudo"}}
        self.assertTrue(np.isnan(msm.target(r, use_pseudo=False)[0]))
        self.assertTrue(np.isnan(msm.target({"labels": {"visible_change": None}, "label_source": {}})[0]))

    def test_checkpoint_loads_into_the_multimodal_satellite_encoder(self):
        tmp = tempfile.mkdtemp()
        model, _ = msm.fit(rows(tmp, 4, 1) + rows(tmp, 4, 0), rows(tmp, 2, 1), epochs=1)
        path = Path(tmp) / "sat.pt"
        torch.save(model.state_dict(), path)
        body, _, _ = mm_model.satellite_cnn()
        state = torch.load(path, map_location="cpu", weights_only=True)
        # the same filter RadarMultimodal.load_component_weights applies
        body.load_state_dict({k: v for k, v in state.items() if not k.startswith(satellite_net.HEAD_PREFIX)})
        self.assertTrue(torch.equal(body[0].weight, model[0].weight))
