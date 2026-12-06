import email.parser
import email.policy
import http.server
import io
import json
import os
import tempfile
import threading
import unittest
from contextlib import redirect_stderr, redirect_stdout

import eval as ev


class Metrics(unittest.TestCase):
    def test_kappa_perfect_and_chance(self):
        self.assertAlmostEqual(ev.cohen_kappa(["ok", "damaged", "ok"], ["ok", "damaged", "ok"]), 1.0)
        self.assertAlmostEqual(ev.cohen_kappa(["ok", "ok", "damaged", "damaged"], ["ok", "damaged", "ok", "damaged"]), 0.0)

    def test_kappa_degenerate_single_label(self):
        self.assertEqual(ev.cohen_kappa(["ok", "ok"], ["ok", "ok"]), 1.0)
        self.assertEqual(ev.cohen_kappa([], []), 0.0)

    def test_percentiles(self):
        values = list(range(1, 101))
        self.assertEqual(ev.percentile(values, 50), 50)
        self.assertEqual(ev.percentile(values, 95), 95)
        self.assertEqual(ev.percentile([7], 95), 7)


class DatasetBase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = self.tmp.name
        for name, labels in (("phone1", {"category": "phone-tablet", "route": "repair",
                                         "parts": {"screen": "damaged", "battery": "ok"}}),
                             ("phone2", {"category": "phone-tablet", "route": "reuse",
                                         "parts": {"screen": "ok", "battery": "ok"}})):
            os.mkdir(os.path.join(root, name))
            for shot in ("screen", "back"):
                with open(os.path.join(root, name, f"{shot}.jpg"), "wb") as fh:
                    fh.write(b"\xff\xd8" + name.encode())
            with open(os.path.join(root, name, "labels.json"), "w", encoding="utf-8") as fh:
                json.dump(labels, fh)
        os.mkdir(os.path.join(root, "not-a-device"))  # no labels.json → skipped
        self.root = root

    def tearDown(self):
        self.tmp.cleanup()


class Dataset(DatasetBase):
    def test_load_devices(self):
        devices = ev.load_devices(self.root)
        self.assertEqual([d.name for d in devices], ["phone1", "phone2"])
        self.assertEqual([s for s, _ in devices[0].shots], ["back", "screen"])

    def test_report_from_fake_assess(self):
        answers = {
            "phone1": {"route": "repair", "observations": [{"part": "screen", "state": "damaged"},
                                                            {"part": "battery", "state": "unseen"}]},
            "phone2": {"route": "repair", "observations": [{"part": "screen", "state": "ok"},
                                                            {"part": "battery", "state": "ok"}]},
        }
        clock = iter([0.0, 0.5, 1.0, 3.0])

        def assess(device):
            return answers[device.name]

        report = ev.evaluate(ev.load_devices(self.root), assess, clock=lambda: next(clock))
        self.assertEqual(report["devices"], 2)
        self.assertEqual(report["route_agreement"], 0.5)
        self.assertEqual(report["per_part"]["screen"]["accuracy"], 1.0)
        self.assertEqual(report["per_part"]["battery"]["accuracy"], 0.5)
        self.assertEqual(report["overall_accuracy"], 0.75)
        self.assertEqual(report["latency_ms"], {"p50": 500, "p95": 2000})
        self.assertIn("kappa", report)
        self.assertEqual(report["errors"], 0)
        self.assertEqual(report["providers_seen"], {"unknown": 2})

    def test_providers_seen_exposes_silent_fallback(self):
        answers = iter([{"provider": "pathumma", "observations": []}, {"provider": "gemini", "observations": []}])
        report = ev.evaluate(ev.load_devices(self.root), lambda d: next(answers), clock=iter(range(10)).__next__)
        self.assertEqual(report["providers_seen"], {"gemini": 1, "pathumma": 1})

    def test_failed_device_counts_as_error(self):
        def assess(device):
            raise RuntimeError("503")

        report = ev.evaluate(ev.load_devices(self.root), assess, clock=iter(range(10)).__next__)
        self.assertEqual(report["errors"], 2)
        self.assertEqual(report["devices"], 2)


class Targets(unittest.TestCase):
    def test_parse_target(self):
        self.assertEqual(ev.parse_target("pathumma=http://h:1/assess"), ("pathumma", "http://h:1/assess"))
        self.assertEqual(ev.parse_target("http://h:1/assess"), ("http://h:1/assess", "http://h:1/assess"))
        for bad in ("x=ftp://h/assess", "x=", "=http://h"):
            with self.assertRaises(ValueError):
                ev.parse_target(bad)

    def test_compare_reports_deltas_against_first_target(self):
        base = {"overall_accuracy": 0.8, "kappa": 0.7, "route_agreement": 0.9, "errors": 0,
                "latency_ms": {"p50": 4000, "p95": 9000}}
        other = {"overall_accuracy": 0.77, "kappa": 0.6, "route_agreement": 0.9, "errors": 1,
                 "latency_ms": {"p50": 3000, "p95": 8000}}
        out = ev.compare({"gemini": base, "pathumma": other})
        self.assertEqual(out["baseline"], "gemini")
        d = out["vs_baseline"]["pathumma"]
        self.assertEqual(d["overall_accuracy"], -0.03)
        self.assertEqual(d["kappa"], -0.1)
        self.assertEqual(d["route_agreement"], 0.0)
        self.assertEqual(d["errors"], 1)
        self.assertEqual(d["latency_p50_ms"], -1000)
        self.assertTrue(d["within_0_05_accuracy"])
        self.assertEqual(ev.compare({"only": base}), {"baseline": "only", "vs_baseline": {}})


class StubAssess(http.server.BaseHTTPRequestHandler):
    received = []

    def log_message(self, *a):
        pass

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"]))
        msg = email.parser.BytesParser(policy=email.policy.default).parsebytes(
            b"Content-Type: " + self.headers["Content-Type"].encode() + b"\r\n\r\n" + body)
        fields = [(p.get_param("name", header="content-disposition"), p.get_content()) for p in msg.iter_parts()]
        StubAssess.received.append({"token": self.headers.get("X-Vision-Token"), "fields": fields})
        out = json.dumps({"provider": "pathumma", "route": "repair",
                          "observations": [{"part": "screen", "state": "damaged"}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)


class OverHttp(DatasetBase):
    def setUp(self):
        super().setUp()
        StubAssess.received = []
        self.server = http.server.HTTPServer(("127.0.0.1", 0), StubAssess)
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/assess"

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        super().tearDown()

    def test_http_assess_sends_multipart_with_token(self):
        device = ev.load_devices(self.root)[0]
        result = ev.http_assess(self.url, "tok", ev.DEFAULT_CATEGORIES)(device)
        self.assertEqual(result["provider"], "pathumma")
        got = StubAssess.received[0]
        self.assertEqual(got["token"], "tok")
        names = [n for n, _ in got["fields"]]
        self.assertEqual(names, ["image", "shot", "image", "shot", "category", "categories"])
        self.assertEqual(got["fields"][1][1], "back")
        self.assertEqual(got["fields"][0][1], b"\xff\xd8phone1")
        self.assertEqual(got["fields"][4][1], "phone-tablet")

    def test_main_runs_each_target_and_compares(self):
        out = io.StringIO()
        with redirect_stdout(out), redirect_stderr(io.StringIO()):
            code = ev.main([self.root, "--target", f"gemini={self.url}", "--target", f"pathumma={self.url}"])
        self.assertEqual(code, 0)
        report = json.loads(out.getvalue())
        self.assertEqual(set(report["targets"]), {"gemini", "pathumma"})
        self.assertEqual(report["targets"]["pathumma"]["providers_seen"], {"pathumma": 2})
        self.assertEqual(report["comparison"]["baseline"], "gemini")
        self.assertEqual(len(StubAssess.received), 4, "one /assess call per device per target")


if __name__ == "__main__":
    unittest.main()
