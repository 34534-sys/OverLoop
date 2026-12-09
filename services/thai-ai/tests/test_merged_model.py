import math
import tempfile
import unittest
from pathlib import Path

import torch
from PIL import Image

from training import merged_model, mm_model


def row(path, labels, sources=None, split="train"):
    full = {c: labels.get(c) for c in merged_model.CLASSES}
    return {"id": str(path), "path": str(path), "split": split, "labels": full,
            "label_source": sources or {c: "human" for c, v in full.items() if v is not None}}


class TargetTest(unittest.TestCase):
    def test_null_and_pseudo_handling(self):
        r = row("x", {"smoke": 1, "waste_pile": 0}, {"smoke": "human", "waste_pile": "pseudo"})
        with_pseudo = merged_model.target(r)
        without = merged_model.target(r, use_pseudo=False)
        self.assertEqual(with_pseudo[0], 1.0)
        self.assertEqual(with_pseudo[2], 0.0)
        self.assertTrue(math.isnan(with_pseudo[1]))
        self.assertTrue(math.isnan(without[2]))

    def test_masked_bce_ignores_unknown_targets(self):
        logits = torch.tensor([[2.0, -1.0], [0.5, 3.0]])
        y = torch.tensor([[1.0, float("nan")], [float("nan"), 0.0]])
        expected = torch.nn.functional.binary_cross_entropy_with_logits(torch.tensor([2.0, 3.0]), torch.tensor([1.0, 0.0]))
        self.assertAlmostEqual(merged_model.masked_bce(logits, y).item(), expected.item(), places=6)
        self.assertEqual(merged_model.masked_bce(logits, torch.full((2, 2), float("nan"))).item(), 0.0)


class ValAuprcTest(unittest.TestCase):
    def test_mean_over_classes_with_both_human_labels_only(self):
        rows = [row("a", {"smoke": 1, "fire": 1}), row("b", {"smoke": 0, "fire": 1}),
                row("c", {"smoke": 1}, {"smoke": "pseudo"})]
        probs = [[0.9, 0.2] + [0] * 5, [0.1, 0.8] + [0] * 5, [0.0, 0.0] + [0] * 5]
        self.assertEqual(merged_model.mean_val_auprc(probs, rows), 1.0)

    def test_none_without_any_evaluable_class(self):
        self.assertIsNone(merged_model.mean_val_auprc([[0.5] * 7], [row("a", {"smoke": 1})]))


class FitTest(unittest.TestCase):
    def test_tiny_run_predicts_probabilities_and_saves_loadable_features(self):
        root = Path(tempfile.mkdtemp())
        rows = []
        for i in range(8):
            p = root / f"{i}.png"
            Image.new("RGB", (40, 30), (255 if i % 2 else 0, 80, 80)).save(p)
            rows.append(row(p, {"smoke": i % 2}, split="train" if i < 6 else "val"))
        model, history = merged_model.fit(rows[:6], rows[6:], epochs=1, size=32, batch=4, pretrained=False)
        self.assertEqual(len(history), 1)
        self.assertIn("val_auprc", history[0])
        probs = merged_model.predict(model, rows, size=32)
        self.assertEqual((len(probs), len(probs[0])), (8, 7))
        self.assertTrue(all(0.0 <= p <= 1.0 for r in probs for p in r))
        body, _, _ = mm_model.efficientnet_image(False)
        body.load_state_dict(mm_model.image_body_state(model.state_dict()), strict=True)


if __name__ == "__main__":
    unittest.main()
