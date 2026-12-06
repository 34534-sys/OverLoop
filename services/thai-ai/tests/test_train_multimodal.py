import json
import tempfile
import unittest
from pathlib import Path

from training import mm_dataset, mm_synthetic, multimodal, run, train_multimodal


def bundle(tmp, sites):
    root = mm_synthetic.write(Path(tmp) / f"syn{sites}", sites=sites, seed=0)
    out = Path(tmp) / f"run{sites}"
    assert run.main(["--export", str(root / "reports.jsonl"), "--out", str(out)]) == 0
    return root, out


def args(root, out_run, out, *extra):
    return ["--run", str(out_run), "--reports", str(root / "reports.jsonl"), "--photos", str(root / "photos"),
            "--text", str(root / "text.jsonl"), "--satellite", str(root / "satellite.jsonl"),
            "--chips", str(root / "chips"), "--out", str(out), *extra]


class TrainMultimodalTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.root, cls.run_dir = bundle(cls.tmp.name, 80)

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_refuses_too_few_reviewed_cases(self):
        root, out_run = bundle(self.tmp.name, 10)
        code = train_multimodal.main(args(root, out_run, Path(self.tmp.name) / "small", "--tiny-encoders"))
        self.assertEqual(code, 2)

    def test_real_run_requires_an_inventory(self):
        self.assertEqual(train_multimodal.main(args(self.root, self.run_dir, Path(self.tmp.name) / "noinv")), 2)

    def test_real_run_rejects_synthetic_inventory(self):
        manifest = json.loads((self.run_dir / "manifest.json").read_text(encoding="utf-8"))
        inv = Path(self.tmp.name) / "inv.jsonl"
        with inv.open("w", encoding="utf-8") as fh:
            for part in ("train", "val", "test"):
                for code in manifest["fusion_split"][part]:
                    fh.write(json.dumps({"id": code, "modality": "fusion", "split": part, "origin": "synthetic",
                                         "label_source": "synthetic", "source_url": "https://example.invalid",
                                         "license": "CC0-1.0"}) + "\n")
        code = train_multimodal.main(args(self.root, self.run_dir, Path(self.tmp.name) / "syninv", "--inventory", str(inv)))
        self.assertEqual(code, 2)

    def test_real_run_refuses_synthetic_rows(self):
        manifest = json.loads((self.run_dir / "manifest.json").read_text(encoding="utf-8"))
        inv = Path(self.tmp.name) / "inv_real.jsonl"
        with inv.open("w", encoding="utf-8") as fh:
            for part in ("train", "val", "test"):
                for code in manifest["fusion_split"][part]:
                    fh.write(json.dumps({"id": code, "modality": "fusion", "split": part, "origin": "real",
                                         "label_source": "human", "source_url": "https://example.invalid",
                                         "license": "CC0-1.0"}) + "\n")
        code = train_multimodal.main(args(self.root, self.run_dir, Path(self.tmp.name) / "synrows", "--inventory", str(inv)))
        self.assertEqual(code, 2)

    def test_gates_need_each_modality_in_every_split(self):
        manifest = json.loads((self.run_dir / "manifest.json").read_text(encoding="utf-8"))
        cases = multimodal.load(self.run_dir / "features.jsonl")
        examples = mm_dataset.training_examples(cases, manifest, multimodal.load(self.root / "reports.jsonl"),
                                                [], multimodal.load(self.root / "satellite.jsonl"),
                                                self.root / "photos", self.root / "chips")
        with self.assertRaisesRegex(ValueError, "text"):
            train_multimodal.gates(examples, manifest, None, tiny=True)

    def test_synthetic_smoke_run_writes_a_shadow_report(self):
        out = Path(self.tmp.name) / "smoke"
        code = train_multimodal.main(args(self.root, self.run_dir, out, "--tiny-encoders",
                                          "--epochs-frozen", "2", "--epochs-unfrozen", "1"))
        self.assertEqual(code, 0)
        report = json.loads((out / "mm_model.json").read_text(encoding="utf-8"))
        self.assertTrue(report["synthetic"])
        self.assertEqual(report["use_mode"], "shadow")
        self.assertFalse(report["queue_ordering"])
        self.assertFalse(report["automatic_alerts"])
        self.assertEqual(report["model_sha256"], mm_dataset.sha256(out / "mm_model.pt"))
        self.assertIsInstance(report["test"]["model"]["auroc"], float)
        self.assertIn("rule_baseline", report["test"])
        self.assertTrue(report["test"]["by_inputs"])
        self.assertGreater(report["temperature"], 0)


if __name__ == "__main__":
    unittest.main()
