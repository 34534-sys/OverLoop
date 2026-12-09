import contextlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import torch

from training import hotspot_dataset, mm_dataset, mm_model, mm_synthetic, multimodal, predict_multimodal, train_multimodal


class PredictMultimodalTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        root = mm_synthetic.write(Path(cls.tmp.name) / "syn", sites=6, seed=1)
        records = multimodal.load(root / "reports.jsonl")
        for r in records:
            r["training_target"] = None  # open, unreviewed cases
            r["outcome"] = "unknown"
        cls.examples = predict_multimodal.scoring_examples(
            records, multimodal.load(root / "text.jsonl"), multimodal.load(root / "satellite.jsonl"),
            root / "photos", root / "chips")
        mean, std = mm_dataset.signal_stats(cls.examples)
        cls.prep = staticmethod(lambda chunk: mm_dataset.to_batch(chunk, True, mean, std))
        torch.manual_seed(0)
        cls.model = mm_model.RadarMultimodal(len(mm_dataset.SIGNAL_KEYS), tiny=True).eval()

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_only_open_cases_with_a_case_code_are_scored(self):
        self.assertTrue(self.examples)
        self.assertTrue(all(e["case_code"] and e["target"] is None for e in self.examples))

    def test_reasons_equal_measured_leave_one_out_deltas(self):
        rows = predict_multimodal.score(self.model, self.examples, self.prep, 1.5)
        ex, row = next((e, r) for e, r in zip(self.examples, rows) if "satellite" in e["inputs"])
        with torch.no_grad():
            full = train_multimodal.sigmoid(self.model(self.prep([ex]))["main"].item() / 1.5)
            without = train_multimodal.sigmoid(self.model(self.prep([ex]), mask_modalities=("satellite",))["main"].item() / 1.5)
        reason = next(r for r in row["reasons"] if r["modality"] == "satellite")
        self.assertAlmostEqual(reason["delta"], round(full - without, 4), places=4)
        self.assertEqual(reason["label"], "ภาพดาวเทียม")
        self.assertEqual({r["modality"] for r in row["reasons"]}, set(ex["inputs"]))

    def test_body_matches_the_api_schema(self):
        rows = predict_multimodal.score(self.model, self.examples, self.prep, 1.0)
        b = predict_multimodal.body(rows, {"model_sha256": "a" * 64, "model": "radar-multimodal-v1"})
        self.assertEqual(set(b), {"model_sha256", "model_version", "scores"})
        for r in b["scores"]:
            self.assertEqual(set(r), {"case_code", "p_confirmed", "reasons", "inputs_present"})
            self.assertTrue(0 <= r["p_confirmed"] <= 1)
            self.assertIn("signals", r["inputs_present"])

    def _bundle(self, name, synthetic, report_edit=None, keep_origin=None):
        """A real tiny checkpoint plus complete report, pointed at the synthetic bundle with open cases."""
        d = Path(self.tmp.name) / name
        d.mkdir()
        torch.manual_seed(0)
        torch.save(mm_model.RadarMultimodal(len(mm_dataset.SIGNAL_KEYS), tiny=True).state_dict(), d / "mm_model.pt")
        mean, std = mm_dataset.signal_stats(self.examples)
        (d / "mm_model.json").write_text(json.dumps({
            "model": "radar-multimodal-v1", "synthetic": synthetic, "tiny_encoders": False, "text_model": "stub-text-model",
            "signal_keys": list(mm_dataset.SIGNAL_KEYS), "signal_mean": mean, "signal_std": std,
            "hotspot_step_features": list(hotspot_dataset.STEP_FEATURES),
            "temperature": 1.0, "model_sha256": mm_dataset.sha256(d / "mm_model.pt")}), encoding="utf-8")
        root = Path(self.tmp.name) / "syn"
        records = multimodal.load(root / "reports.jsonl")
        for r in records:
            r["training_target"] = None
            r["outcome"] = "unknown"
        rows = {"reports": records, "text": multimodal.load(root / "text.jsonl"),
                "satellite": multimodal.load(root / "satellite.jsonl")}
        paths = {}
        for kind, items in rows.items():  # a real-looking bundle carries no synthetic origin, unless asked
            items = [{k: v for k, v in r.items() if k != "origin" or kind == keep_origin} for r in items]
            paths[kind] = d / f"{kind}.jsonl"
            paths[kind].write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in items), encoding="utf-8")
        if report_edit:
            meta = json.loads((d / "mm_model.json").read_text(encoding="utf-8"))
            for k, v in report_edit.items():
                meta.pop(k) if v is KeyError else meta.__setitem__(k, v)
            (d / "mm_model.json").write_text(json.dumps(meta), encoding="utf-8")
        return d, ["--model", str(d), "--reports", str(paths["reports"]), "--photos", str(root / "photos"),
                   "--text", str(paths["text"]), "--satellite", str(paths["satellite"]),
                   "--chips", str(root / "chips"), "--out", str(d / "scores.json"),
                   "--post", "https://example.invalid/api/v1/internal/model-scores"]

    def _run_main(self, argv, token="test-token-not-real"):
        err = io.StringIO()
        env = {"MODEL_SCORES_TOKEN": token} if token else {}
        real_model, real_batch = mm_model.RadarMultimodal, mm_dataset.to_batch
        fake_transformers = mock.MagicMock()  # the checkpoint is tiny: pretend it is a full one without downloads
        with mock.patch.dict(os.environ, env), mock.patch.object(predict_multimodal, "post") as post, \
                mock.patch.dict("sys.modules", {"transformers": fake_transformers}), \
                mock.patch.object(mm_model, "RadarMultimodal", lambda n, tiny, **kw: real_model(n, tiny=True)), \
                mock.patch.object(mm_dataset, "to_batch", lambda ch, tiny, m, sd, tok=None: real_batch(ch, True, m, sd)), \
                contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
            if not token:
                os.environ.pop("MODEL_SCORES_TOKEN", None)
            code = predict_multimodal.main(argv)
        return code, post, err.getvalue()

    def test_synthetic_model_scores_are_never_posted(self):
        _, argv = self._bundle("synthetic-model", True)
        code, post, err = self._run_main(argv)
        self.assertEqual(code, 2)
        post.assert_not_called()
        self.assertIn("ข้อมูลจำลอง", err)

    def test_post_refused_when_synthetic_flag_missing(self):
        _, argv = self._bundle("no-flag", False, report_edit={"synthetic": KeyError})
        code, post, _ = self._run_main(argv)
        self.assertEqual(code, 2)
        post.assert_not_called()

    def test_post_refused_for_tiny_encoders(self):
        _, argv = self._bundle("tiny", False, report_edit={"tiny_encoders": True})
        code, post, _ = self._run_main(argv)
        self.assertEqual(code, 2)
        post.assert_not_called()

    def test_post_refused_when_any_input_row_is_synthetic(self):
        for kind in ("reports", "text", "satellite"):
            with self.subTest(kind=kind):
                _, argv = self._bundle(f"origin-{kind}", False, keep_origin=kind)
                code, post, _ = self._run_main(argv)
                self.assertEqual(code, 2)
                post.assert_not_called()

    def test_one_example_per_case_keeps_the_latest_report(self):
        root = Path(self.tmp.name) / "syn"
        a = dict(multimodal.load(root / "reports.jsonl")[0], training_target=None, outcome="unknown", photos=[])
        old = dict(a, report_code="OLD", created_at="2026-01-01T00:00:00Z")
        new = dict(a, report_code="NEW", created_at="2026-01-02T00:00:00Z")
        for order in ([old, new], [new, old]):
            got = predict_multimodal.scoring_examples(order, [], [], root / "photos", root / "chips")
            self.assertEqual([e["report_code"] for e in got], ["NEW"])

    def test_latest_report_is_chosen_by_time_not_by_text(self):
        root = Path(self.tmp.name) / "syn"
        a = dict(multimodal.load(root / "reports.jsonl")[0], training_target=None, outcome="unknown", photos=[])
        # Go's RFC3339Nano drops trailing zeros: as text ":00Z" sorts after ":00.5Z" though it is earlier.
        earlier = dict(a, report_code="EARLIER", created_at="2026-01-02T10:00:00Z")
        later = dict(a, report_code="LATER", created_at="2026-01-02T10:00:00.5Z")
        later_offset = dict(a, report_code="OFFSET", created_at="2026-01-02T17:00:01+07:00")  # 10:00:01Z
        got = predict_multimodal.scoring_examples([earlier, later], [], [], root / "photos", root / "chips")
        self.assertEqual([e["report_code"] for e in got], ["LATER"])
        got = predict_multimodal.scoring_examples([later_offset, later], [], [], root / "photos", root / "chips")
        self.assertEqual([e["report_code"] for e in got], ["OFFSET"])

    def test_only_open_or_inspecting_cases_are_scored(self):
        root = Path(self.tmp.name) / "syn"
        a = dict(multimodal.load(root / "reports.jsonl")[0], training_target=None, outcome="unknown", photos=[])
        for status, expected in (("open", 1), ("inspecting", 1), ("closed", 0), ("found", 0), ("not_found", 0)):
            got = predict_multimodal.scoring_examples([dict(a, case_status=status)], [], [], root / "photos", root / "chips")
            self.assertEqual(len(got), expected, status)

    def test_post_reports_unknown_cases_from_the_api(self):
        class Res:
            status = 200

            def __init__(self, body):
                self.body = body

            def read(self):
                return json.dumps(self.body).encode()

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

        payload = {"model_sha256": "a" * 64, "model_version": "v", "scores": [{"case_code": "CS-A"}, {"case_code": "CS-B"}]}
        with mock.patch.object(predict_multimodal.OPENER, "open",
                               return_value=Res({"stored": 1, "unknown_cases": ["CS-B"]})):
            unknown = predict_multimodal.post("https://example.invalid/api/v1/internal/model-scores", payload, "test-token-not-real")
        self.assertEqual(unknown, ["CS-B"])

    def test_decided_cases_are_not_scored(self):
        root = Path(self.tmp.name) / "syn"
        a = dict(multimodal.load(root / "reports.jsonl")[0], training_target=None)
        for outcome in ("confirmed", "not_found"):
            got = predict_multimodal.scoring_examples([dict(a, outcome=outcome)], [], [], root / "photos", root / "chips")
            self.assertEqual(got, [])

    def test_no_open_cases_is_a_clean_exit(self):
        _, argv = self._bundle("no-open", False)
        reports = Path(argv[argv.index("--reports") + 1])
        rows = [dict(json.loads(l), outcome="confirmed") for l in reports.read_text(encoding="utf-8").splitlines()]
        reports.write_text("\n".join(json.dumps(r, ensure_ascii=False) for r in rows), encoding="utf-8")
        code, post, err = self._run_main(argv)
        self.assertEqual(code, 0)
        post.assert_not_called()

    def test_real_model_scores_are_posted_once_with_the_body(self):
        d, argv = self._bundle("real-model", False)
        code, post, err = self._run_main(argv)
        self.assertEqual(code, 0, err)
        post.assert_called_once()
        url, payload, token = post.call_args.args
        self.assertEqual(set(payload), {"model_sha256", "model_version", "scores"})
        self.assertTrue(payload["scores"])
        self.assertEqual(token, "test-token-not-real")

    def test_model_trained_before_the_hotspot_modality_is_refused(self):
        _, argv = self._bundle("pre-hotspot", False, report_edit={"hotspot_step_features": KeyError})
        code, post, err = self._run_main(argv)
        self.assertEqual(code, 2)
        post.assert_not_called()
        self.assertIn("จุดความร้อน", err)

    def test_reasons_include_hotspots_when_present(self):
        d, argv = self._bundle("hot-reasons", False)
        code, post, err = self._run_main(argv)
        self.assertEqual(code, 0, err)
        payload = post.call_args.args[1]
        with_hot = [r for r in payload["scores"] if "hotspots" in r["inputs_present"]]
        self.assertTrue(with_hot)
        self.assertTrue(all("hotspots" in [x["modality"] for x in r["reasons"]] for r in with_hot))

    def test_post_without_token_is_refused(self):
        _, argv = self._bundle("no-token", False)
        code, post, err = self._run_main(argv, token="")
        self.assertEqual(code, 2)
        post.assert_not_called()
        self.assertIn("MODEL_SCORES_TOKEN", err)

    def test_plain_http_is_refused_before_any_request(self):
        with mock.patch.object(predict_multimodal, "OPENER") as opener:
            with self.assertRaises(ValueError):
                predict_multimodal.post("http://example.invalid/x", {"scores": [{}]}, "t")
        opener.open.assert_not_called()

    def test_redirects_are_refused_so_the_token_never_travels(self):
        handler = predict_multimodal.NoRedirect()
        with self.assertRaises(ValueError):
            handler.redirect_request(None, None, 307, "Temporary Redirect", {}, "https://elsewhere.invalid/")


if __name__ == "__main__":
    unittest.main()
