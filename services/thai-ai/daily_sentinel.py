"""Daily Sentinel-2 change scan of the radar's top sites, run outside Render (GitHub Actions).

1. GET  {API_URL}/api/v1/internal/signals/targets  (site ids + points, no names)
2. For each site: newest cloud-filtered before/after scene pair on one tile (Earth Search STAC),
   dNBR / dBSI / dNDVI over a 1 x 1 km window with SCL cloud masking (sentinel_change.py).
3. POST {API_URL}/api/v1/internal/signals  with the sites that changed.

Requires: pip install numpy rasterio. Env: API_URL, SIGNALS_TOKEN (never on the command line).
Example: SIGNALS_TOKEN=... API_URL=https://api.example python3 daily_sentinel.py --dry-run
A change signal says only that the ground changed; it is never a finding of illegal dumping.
"""

import argparse
import json
import math
import os
import sys
from datetime import date, timedelta
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

import sentinel_change

MODEL = "sentinel-daily-indices"
MODEL_VERSION = "v1"
BANDS = sentinel_change.INDEX_BANDS
MAX_PAIRS = 12
DNBR_MIN, DBSI_MIN = 0.1, 0.05  # below both: no strong change (not an absence-of-risk verdict)


class JobError(Exception):
    """A failure to report in Thai; exit code 1 = setup, 2 = API."""

    def __init__(self, message, code=2):
        super().__init__(message)
        self.code = code


def urllib_http(method, url, headers, body=None):
    req = Request(url, data=body, headers=headers, method=method)
    try:
        with urlopen(req, timeout=60) as res:
            return res.status, res.read(2_000_000)
    except HTTPError as e:
        return e.code, b""


def api_call(http, method, url, token, body=None):
    headers = {"X-Signals-Token": token, "Accept": "application/json", "User-Agent": "overloop-daily-sentinel"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    try:
        status, raw = http(method, url, headers, body)
    except (URLError, OSError) as e:
        raise JobError(f"เชื่อมต่อ API ไม่ได้ ({type(e).__name__}) กรุณาตรวจ API_URL และลองใหม่")
    if status == 401:
        raise JobError("API ปฏิเสธรหัส SIGNALS_TOKEN กรุณาตรวจว่าตรงกับค่าบน Render")
    if status == 404:
        raise JobError("ไม่พบ endpoint สัญญาณ: ยังไม่ได้ตั้ง SIGNALS_TOKEN บน Render หรือ API_URL ผิด")
    if status == 429:
        raise JobError("API แจ้งว่าส่งถี่เกินไป กรุณารอสักครู่แล้วลองใหม่")
    if status >= 400:
        raise JobError(f"API ตอบกลับผิดพลาด (HTTP {status})")
    try:
        return json.loads(raw or b"{}")
    except ValueError:
        raise JobError("API ตอบกลับข้อมูลที่อ่านไม่ได้")


def valid_site(s):
    try:
        lat, lng = float(s["lat"]), float(s["lng"])
    except (KeyError, TypeError, ValueError):
        return False
    sid = s.get("site_id")
    return (isinstance(sid, str) and 0 < len(sid) <= 100 and math.isfinite(lat) and math.isfinite(lng)
            and 5 <= lat <= 21 and 97 <= lng <= 106)


def usable(scenes):
    return [x for x in scenes if all(k in x.get("assets", {}) for k in BANDS)]


def reason_th(r, before, after):
    parts = []
    if r["dnbr"] >= DNBR_MIN:
        parts.append(f"ร่องรอยไหม้หรือพืชหายไป (dNBR +{r['dnbr']:.2f})")
    if r["dbsi"] >= DBSI_MIN:
        parts.append(f"ดินโล่งเพิ่มขึ้น (dBSI +{r['dbsi']:.2f})")
    span = f"{before['properties']['datetime'][:10]} ถึง {after['properties']['datetime'][:10]}"
    return "ภาพ Sentinel-2 ช่วง " + span + " พบ" + " และ".join(parts) + " ต้องตรวจสอบหลักฐานเพิ่มเติม"


def weight(r):
    w = max((r["dnbr"] - DNBR_MIN) / 0.4, (r["dbsi"] - DBSI_MIN) / 0.2, 0.0)
    return round(min(w, 1.0), 3)


def scan_site(site, search, compute, start, end, log):
    lat, lng = float(site["lat"]), float(site["lng"])
    try:
        scenes = usable(search(lat, lng, start, end))
    except (URLError, OSError, ValueError, KeyError) as e:
        log(f"ข้าม {site['site_id']}: ค้นภาพดาวเทียมไม่ได้ ({type(e).__name__})")
        return None
    for before, after in list(sentinel_change.pairs(scenes))[:MAX_PAIRS]:
        try:
            r = compute(before, after, lat, lng)
        except (ValueError, OSError) as e:
            log(f"ข้ามคู่ภาพ {before['id']} / {after['id']}: {e}")
            continue
        if not all(math.isfinite(r[k]) for k in ("dnbr", "dbsi", "dndvi", "coverage")):
            continue
        if r["dnbr"] < DNBR_MIN and r["dbsi"] < DBSI_MIN:
            log(f"{site['site_id']}: ไม่พบการเปลี่ยนแปลงชัดเจน")
            return None
        return {"site_id": site["site_id"], "lat": round(lat, 5), "lng": round(lng, 5),
                "observed_at": after["properties"]["datetime"], "before_id": before["id"], "after_id": after["id"],
                "dnbr": round(r["dnbr"], 4), "dbsi": round(r["dbsi"], 4), "dndvi": round(r["dndvi"], 4),
                "cloud_cover": round(1 - r["coverage"], 3), "resolution_m": 20, "weight": weight(r),
                "reason_th": reason_th(r, before, after)}
    log(f"ข้าม {site['site_id']}: ไม่มีคู่ภาพที่เมฆไม่บัง")
    return None


def main(argv=None, http=urllib_http, search=sentinel_change.search, compute=sentinel_change.change_indices,
         env=None, today=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--limit", type=int, default=20, help="sites to scan (API caps at 50)")
    ap.add_argument("--days", type=int, default=60, help="look back this many days for scene pairs")
    ap.add_argument("--batch", type=int, default=100, help="signals per POST (API caps at 200)")
    ap.add_argument("--dry-run", action="store_true", help="scan and print the payload; do not POST")
    args = ap.parse_args(argv)
    env = os.environ if env is None else env
    log = lambda m: print(m, file=sys.stderr)
    try:
        token, api = env.get("SIGNALS_TOKEN", ""), env.get("API_URL", "").rstrip("/")
        if not token:
            raise JobError("ยังไม่ได้ตั้ง SIGNALS_TOKEN (ใส่เป็น secret ห้ามใส่ในคำสั่ง)", 1)
        if not api:
            raise JobError("ยังไม่ได้ตั้ง API_URL เช่น https://<api>.onrender.com", 1)
        u = urlparse(api)
        if u.scheme != "https" and not (u.scheme == "http" and u.hostname in ("localhost", "127.0.0.1")):
            raise JobError("API_URL ต้องเป็น https:// เพื่อไม่ให้รหัสหลุดระหว่างทาง", 1)
        if not 1 <= args.limit <= 50 or not 1 <= args.batch <= 200 or not 10 <= args.days <= 90:
            raise JobError("ค่า --limit (1-50), --batch (1-200) หรือ --days (10-90) ไม่ถูกต้อง", 1)
        end = date.fromisoformat(today) if today else date.today()
        start = end - timedelta(days=args.days)

        listing = api_call(http, "GET", f"{api}/api/v1/internal/signals/targets?limit={args.limit}", token)
        sites = [s for s in listing.get("sites", []) if isinstance(s, dict) and valid_site(s)]
        log(f"ได้รายการพื้นที่ {len(sites)} จุด")
        signals = []
        for site in sites:
            sig = scan_site(site, search, compute, start.isoformat(), end.isoformat(), log)
            if sig:
                signals.append(sig)
        if args.dry_run:
            print(json.dumps({"model": MODEL, "model_version": MODEL_VERSION, "signals": signals},
                             ensure_ascii=False, indent=2))
            return 0
        stored = duplicates = 0
        for i in range(0, len(signals), args.batch):
            body = json.dumps({"model": MODEL, "model_version": MODEL_VERSION,
                               "signals": signals[i:i + args.batch]}).encode()
            res = api_call(http, "POST", f"{api}/api/v1/internal/signals", token, body)
            stored += int(res.get("stored", 0))
            duplicates += int(res.get("duplicates", 0))
        log(f"เสร็จแล้ว: พบการเปลี่ยนแปลง {len(signals)} จุด บันทึกใหม่ {stored} ซ้ำ {duplicates}")
        return 0
    except JobError as e:
        log(f"ผิดพลาด: {e}")
        return e.code


if __name__ == "__main__":
    raise SystemExit(main())
