import io
import json
import unittest
from contextlib import redirect_stderr, redirect_stdout

import daily_sentinel
from sentinel_change import indices_from_bands

try:
    import numpy as np
except ImportError:  # pragma: no cover
    np = None


def scene(name, when, grid="MGRS-47PQR"):
    assets = {k: {"href": "https://sentinel-cogs.s3.us-west-2.amazonaws.com/x.tif"} for k in daily_sentinel.BANDS}
    return {"id": name, "assets": assets, "properties": {"datetime": when, "grid:code": grid, "eo:cloud_cover": 3}}


class FakeHTTP:
    """Records requests; answers GET targets and POST signals like the API."""

    def __init__(self, sites=None, get_status=200, post_status=200):
        self.calls = []
        self.sites = sites if sites is not None else [{"site_id": "c:13.700:101.200", "lat": 13.7, "lng": 101.2}]
        self.get_status, self.post_status = get_status, post_status

    def __call__(self, method, url, headers, body=None):
        self.calls.append((method, url, dict(headers), body))
        if method == "GET":
            return self.get_status, json.dumps({"sites": self.sites}).encode()
        payload = json.loads(body)
        return self.post_status, json.dumps({"stored": len(payload["signals"]), "duplicates": 0,
                                             "unknown_sites": [], "outside": 0}).encode()


def fake_search(lat, lng, start, end):
    return [scene("S2A_before", "2026-11-01T03:30:00Z"), scene("S2A_after", "2026-11-26T03:30:00Z")]


def burnt(before, after, lat, lng):
    return {"dnbr": 0.34, "dbsi": 0.09, "dndvi": -0.25, "coverage": 0.92}


def unchanged(before, after, lat, lng):
    return {"dnbr": 0.01, "dbsi": 0.0, "dndvi": 0.01, "coverage": 0.95}


def cloudy(before, after, lat, lng):
    raise ValueError("Cloud-free overlap too small (12.0%)")


def run(argv, http, compute=burnt, env=None):
    out, err = io.StringIO(), io.StringIO()
    env = {"SIGNALS_TOKEN": "tok-secret", "API_URL": "https://api.example.test"} if env is None else env
    with redirect_stdout(out), redirect_stderr(err):
        code = daily_sentinel.main(argv, http=http, search=fake_search, compute=compute, env=env,
                                   today="2026-12-01")
    return code, out.getvalue(), err.getvalue()


@unittest.skipIf(np is None, "needs numpy")
class Indices(unittest.TestCase):
    def bands(self, nir, swir22, red=600, blue=400, swir16=None, scl=4, n=10):
        swir16 = swir22 if swir16 is None else swir16
        full = lambda v: np.full((n, n), v, dtype=float)
        return {"nir08": full(nir), "swir22": full(swir22), "red": full(red), "blue": full(blue),
                "swir16": full(swir16), "scl": full(scl)}

    def test_burn_raises_dnbr_and_bsi_and_drops_ndvi(self):
        before = self.bands(nir=3000, swir22=1000, red=500)
        after = self.bands(nir=1500, swir22=2000, red=1200, swir16=2600)
        out = indices_from_bands(before, after)
        self.assertGreater(out["dnbr"], 0.5)
        self.assertGreater(out["dbsi"], 0.1)
        self.assertLess(out["dndvi"], -0.3)
        self.assertAlmostEqual(out["coverage"], 1.0)

    def test_scl_cloud_pixels_are_masked(self):
        before = self.bands(nir=3000, swir22=1000)
        after = self.bands(nir=3000, swir22=1000)
        after["scl"][:, :] = 9  # cloud high probability everywhere
        with self.assertRaisesRegex(ValueError, "Cloud"):
            indices_from_bands(before, after)
        after["scl"][:8, :] = 4  # 80% clear is enough
        self.assertAlmostEqual(indices_from_bands(before, after)["coverage"], 0.8)


class DailyJob(unittest.TestCase):
    def test_posts_change_signals_with_token_header_and_scene_ids(self):
        http = FakeHTTP()
        code, out, err = run([], http)
        self.assertEqual(code, 0, err)
        get, post = http.calls
        self.assertEqual(get[0], "GET")
        self.assertTrue(get[1].startswith("https://api.example.test/api/v1/internal/signals/targets?limit="))
        self.assertEqual(get[2]["X-Signals-Token"], "tok-secret")
        self.assertEqual(post[1], "https://api.example.test/api/v1/internal/signals")
        body = json.loads(post[3])
        sig = body["signals"][0]
        self.assertEqual((sig["before_id"], sig["after_id"], sig["site_id"]), ("S2A_before", "S2A_after", "c:13.700:101.200"))
        self.assertEqual(sig["observed_at"], "2026-11-26T03:30:00Z")
        self.assertTrue(0 < sig["weight"] <= 1)
        self.assertEqual(sig["cloud_cover"], 0.08)
        self.assertTrue(any("฀" <= ch <= "๿" for ch in sig["reason_th"]))
        self.assertEqual(body["model"], daily_sentinel.MODEL)
        self.assertNotIn("tok-secret", out + err)

    def test_dry_run_never_posts(self):
        http = FakeHTTP()
        code, out, _ = run(["--dry-run"], http)
        self.assertEqual(code, 0)
        self.assertEqual([c[0] for c in http.calls], ["GET"])
        self.assertEqual(len(json.loads(out)["signals"]), 1)

    def test_no_change_or_cloudy_sites_post_nothing(self):
        for compute in (unchanged, cloudy):
            http = FakeHTTP()
            code, _, err = run([], http, compute=compute)
            self.assertEqual(code, 0, err)
            self.assertEqual([c[0] for c in http.calls], ["GET"])

    def test_missing_token_or_url_fails_in_thai_without_calling(self):
        for env in ({"API_URL": "https://api.example.test"}, {"SIGNALS_TOKEN": "x"}):
            http = FakeHTTP()
            code, _, err = run([], http, env=env)
            self.assertEqual(code, 1)
            self.assertEqual(http.calls, [])
            self.assertTrue(any("฀" <= ch <= "๿" for ch in err))

    def test_plain_http_api_is_refused_except_localhost(self):
        http = FakeHTTP()
        code, _, err = run([], http, env={"SIGNALS_TOKEN": "x", "API_URL": "http://api.example.test"})
        self.assertEqual(code, 1)
        self.assertEqual(http.calls, [])
        code, _, _ = run(["--dry-run"], FakeHTTP(), env={"SIGNALS_TOKEN": "x", "API_URL": "http://localhost:8080"})
        self.assertEqual(code, 0)

    def test_api_errors_are_reported_in_thai(self):
        code, _, err = run([], FakeHTTP(get_status=401))
        self.assertEqual(code, 2)
        self.assertIn("รหัส", err)
        code, _, err = run([], FakeHTTP(post_status=500))
        self.assertEqual(code, 2)
        self.assertNotIn("tok-secret", err)

    def test_bad_sites_from_api_are_skipped(self):
        http = FakeHTTP(sites=[{"site_id": "c:1", "lat": 40.0, "lng": 101.0}, {"site_id": "x", "lat": "a", "lng": 1}])
        code, _, _ = run([], http)
        self.assertEqual(code, 0)
        self.assertEqual([c[0] for c in http.calls], ["GET"])

    def test_large_batches_are_split(self):
        sites = [{"site_id": f"c:13.{i:03d}:101.200", "lat": 13.0 + i / 1000, "lng": 101.2} for i in range(5)]
        http = FakeHTTP(sites=sites)
        code, _, _ = run(["--batch", "2"], http)
        self.assertEqual(code, 0)
        self.assertEqual([c[0] for c in http.calls], ["GET", "POST", "POST", "POST"])


if __name__ == "__main__":
    unittest.main()
