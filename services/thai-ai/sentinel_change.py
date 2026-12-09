"""Create a reviewable Sentinel-2 change signal from real Earth Search COG imagery.

Requires: pip install numpy rasterio
Example: python3 sentinel_change.py --lat 13.75 --lng 101.35 --start 2024-01-01 --end 2024-03-01
Pass --api-base and set OVERLOOP_ADMIN_TOKEN to post a candidate to the admin-only API.
The result says only that vegetation/ground changed; it cannot identify illegal dumping.
"""

import argparse
import base64
import hashlib
import io
import json
import os
from datetime import datetime
from urllib.request import Request, urlopen

STAC_SEARCH = "https://earth-search.aws.element84.com/v1/search"
VALID_SCL = {2, 4, 5, 6, 7}  # reject no-data, cloud shadow, clouds, cirrus, snow


def search(lat, lng, start, end):
    body = json.dumps({"collections": ["sentinel-2-l2a"],
                       "bbox": [lng - 0.003, lat - 0.003, lng + 0.003, lat + 0.003],
                       "datetime": f"{start}T00:00:00Z/{end}T23:59:59Z", "limit": 100}).encode()
    with urlopen(Request(STAC_SEARCH, data=body, headers={"Content-Type": "application/json"}), timeout=30) as res:
        rows = json.load(res)["features"]
    return sorted([x for x in rows if x["properties"].get("eo:cloud_cover", 100) <= 30 and
                   all(k in x.get("assets", {}) for k in ("nir08", "swir22", "scl"))],
                  key=lambda x: x["properties"]["datetime"])


def choose_pair(scenes):
    for pair in pairs(scenes):
        return pair
    raise ValueError("No cloud-filtered before/after pair on the same tile, 5–45 days apart")


def pairs(scenes):
    """Newest scene pairs first; later candidates can replace cloudy or empty crops."""
    for after in reversed(scenes):
        for before in reversed(scenes):
            days = (datetime.fromisoformat(after["properties"]["datetime"].replace("Z", "+00:00")) -
                    datetime.fromisoformat(before["properties"]["datetime"].replace("Z", "+00:00"))).days
            if 5 <= days <= 45 and before["properties"].get("grid:code") == after["properties"].get("grid:code"):
                yield before, after


def read_band(scene, key, lat, lng, radius_deg=0.002, size=32):
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.vrt import WarpedVRT
    from rasterio.windows import from_bounds

    href = scene["assets"][key]["href"]
    if not href.startswith("https://sentinel-cogs.s3.us-west-2.amazonaws.com/"):
        raise ValueError("Unexpected raster host")
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"), rasterio.open(href) as src:
        with WarpedVRT(src, crs="EPSG:4326", resampling=Resampling.nearest if key == "scl" else Resampling.bilinear) as vrt:
            window = from_bounds(lng - radius_deg, lat - radius_deg, lng + radius_deg, lat + radius_deg, vrt.transform)
            return vrt.read(1, window=window, out_shape=(size, size),
                            resampling=Resampling.nearest if key == "scl" else Resampling.bilinear)


def change(before, after, lat, lng):
    import numpy as np

    bnir, bswir, bscl = (read_band(before, k, lat, lng) for k in ("nir08", "swir22", "scl"))
    anir, aswir, ascl = (read_band(after, k, lat, lng) for k in ("nir08", "swir22", "scl"))
    valid = np.isin(bscl, list(VALID_SCL)) & np.isin(ascl, list(VALID_SCL)) & (bnir > 0) & (bswir > 0) & (anir > 0) & (aswir > 0)
    coverage = float(valid.mean())
    if coverage < 0.7:
        raise ValueError(f"Cloud-free overlap too small ({coverage:.1%})")
    bnbr = (bnir.astype(float) - bswir) / (bnir + bswir)
    anbr = (anir.astype(float) - aswir) / (anir + aswir)
    dnbr = bnbr[valid] - anbr[valid]
    return float(np.median(dnbr)), coverage


INDEX_BANDS = ("nir08", "swir22", "swir16", "red", "blue", "scl")
WINDOW_DEG = 0.0045  # half-width: about a 1 x 1 km window around the site


def indices_from_bands(before, after, min_coverage=0.7):
    """Median dNBR, dBSI (after - before) and dNDVI (after - before) over pixels clear in both
    scenes by SCL. Positive dNBR = burn/vegetation loss; positive dBSI = more bare soil."""
    import numpy as np

    def ratio(a, b):
        with np.errstate(divide="ignore", invalid="ignore"):
            return (a - b) / (a + b)

    b = {k: np.asarray(v, dtype=float) for k, v in before.items()}
    a = {k: np.asarray(v, dtype=float) for k, v in after.items()}
    valid = np.isin(b["scl"], list(VALID_SCL)) & np.isin(a["scl"], list(VALID_SCL))
    for x in (a, b):
        for k in ("nir08", "swir22", "swir16", "red", "blue"):
            valid &= x[k] > 0
    coverage = float(valid.mean())
    if coverage < min_coverage:
        raise ValueError(f"Cloud-free overlap too small ({coverage:.1%})")
    nbr = lambda x: ratio(x["nir08"], x["swir22"])
    bsi = lambda x: ratio(x["swir16"] + x["red"], x["nir08"] + x["blue"])
    ndvi = lambda x: ratio(x["nir08"], x["red"])
    return {"dnbr": float(np.median((nbr(b) - nbr(a))[valid])),
            "dbsi": float(np.median((bsi(a) - bsi(b))[valid])),
            "dndvi": float(np.median((ndvi(a) - ndvi(b))[valid])),
            "coverage": coverage}


def change_indices(before, after, lat, lng, radius_deg=WINDOW_DEG, size=50):
    """Read the 1 x 1 km window from both scenes (20 m, so 50 x 50 px) and compute the indices."""
    read = lambda s: {k: read_band(s, k, lat, lng, radius_deg=radius_deg, size=size) for k in INDEX_BANDS}
    return indices_from_bands(read(before), read(after))


def candidate(before, after, lat, lng, delta, coverage):
    import math

    if not math.isfinite(delta) or not 0 <= coverage <= 1:
        raise ValueError("Invalid image statistic")
    if delta < 0.1:
        return None  # no strong vegetation change; not an absence-of-risk verdict
    ref = hashlib.sha256(f"{before['id']}:{after['id']}:{lat:.4f}:{lng:.4f}".encode()).hexdigest()[:32]
    return {"lat": lat, "lng": lng, "observed_at": after["properties"]["datetime"],
            "source_ref": "s2-dnbr-" + ref, "before_id": before["id"], "after_id": after["id"],
            "index": "dNBR", "delta": round(delta, 4), "strength": round(min((delta - 0.1) / 0.4, 1), 3),
            "cloud_cover": round(1 - coverage, 3), "resolution_m": 20, "processor": "sentinel-dnbr-heuristic-v1"}


def preview(scene, lat, lng):
    """Small true-colour scene crop for officer review, never a model input."""
    import numpy as np
    from PIL import Image

    bands = [read_band(scene, key, lat, lng, size=64) for key in ("red", "green", "blue")]
    rgb = np.stack([np.clip(b.astype("float32") / 3000 * 255, 0, 255) for b in bands], axis=-1).astype("uint8")
    image = Image.fromarray(rgb).resize((256, 256), Image.Resampling.NEAREST)
    output = io.BytesIO()
    image.save(output, format="JPEG", quality=75, optimize=True)
    return base64.b64encode(output.getvalue()).decode("ascii")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    for name in ("lat", "lng"):
        ap.add_argument("--" + name, type=float, required=True)
    for name in ("start", "end"):
        ap.add_argument("--" + name, required=True)
    ap.add_argument("--api-base", help="Admin API base URL; omit to print only")
    ap.add_argument("--previews", action="store_true", help="Include small RGB evidence crops")
    args = ap.parse_args(argv)
    scenes = search(args.lat, args.lng, args.start, args.end)
    found = None
    for before, after in list(pairs(scenes))[:12]:
        try:
            delta, coverage = change(before, after, args.lat, args.lng)
        except ValueError:
            continue
        found = before, after, delta, coverage
        break
    if found is None:
        raise ValueError("No usable cloud-free scene pair at this location")
    before, after, delta, coverage = found
    result = candidate(before, after, args.lat, args.lng, delta, coverage)
    if result is None:
        print(json.dumps({"status": "no_change_candidate", "delta": delta, "coverage": coverage}))
        return 0
    if args.previews:
        result["before_preview"] = preview(before, args.lat, args.lng)
        result["after_preview"] = preview(after, args.lat, args.lng)
    if args.api_base:
        token = os.environ.get("OVERLOOP_ADMIN_TOKEN")
        if not token:
            raise ValueError("Set OVERLOOP_ADMIN_TOKEN; never pass the token on the command line")
        url = args.api_base.rstrip("/") + "/api/v1/admin/signals/satellite"
        req = Request(url, data=json.dumps(result).encode(), headers={"Content-Type": "application/json",
                                                               "Authorization": "Bearer " + token})
        with urlopen(req, timeout=30) as res:
            print(res.read().decode())
    else:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
