"""Before/after Sentinel-2 chips and their visible_change labels from burn2scar masks.

Mask values (burn2scar README): 0 clear, 2 fresh_burn, 3 old_burn, 7 older_burn, 6 water, 4 cloud, 5 shadow,
255 no data. Labels come only from the mask; a fire whose dNBR evidence is not burn or weak gives no positive.
"""

import re
from datetime import date, timedelta
from pathlib import Path

import numpy as np

import sentinel_change

from . import scene_candidates

WINDOW_DEG = 0.008   # half-width of the read window
WINDOW_PX = 128
CHIP_PX = 32
PX_DEG = 2 * WINDOW_DEG / WINDOW_PX   # 0.000125° per pixel, same as read_band's 0.004° / 32
OFFSETS = [(48, 48), (0, 0), (0, 96), (96, 0), (96, 96)]   # (row, col) origins, centre first
POSITIVE_SHARE = 0.05
MIN_VALID = 0.7
CONFIRMED = {"burn", "weak"}
HIDDEN = {4, 5, 255}
OLDER = {3, 7}
BEFORE_DAYS = 60
COG_HOST = "https://sentinel-cogs.s3.us-west-2.amazonaws.com/"


def cut(window):
    return [window[r:r + CHIP_PX, c:c + CHIP_PX] for r, c in OFFSETS]


def chip_centre(lat, lng, origin):
    r, c = origin
    mid = (r + CHIP_PX / 2) - WINDOW_PX / 2, (c + CHIP_PX / 2) - WINDOW_PX / 2
    return lat - mid[0] * PX_DEG, lng + mid[1] * PX_DEG   # rows grow southwards


def label(mask_chip, valid, dnbr_flag):
    ok = valid & ~np.isin(mask_chip, list(HIDDEN))
    if ok.mean() < MIN_VALID:
        return None, "insufficient clear overlap"
    seen = mask_chip[ok]
    if np.isin(seen, list(OLDER)).any():
        return None, None
    share = float((seen == 2).mean())
    if share >= POSITIVE_SHARE:
        return (1, None) if dnbr_flag in CONFIRMED else (None, None)
    return (0, None) if share == 0 else (None, None)


def stack(bnir, bswir, anir, aswir, valid):
    channels = [np.clip(x.astype("float32") / 10000, 0, 1) for x in (bnir, bswir, anir, aswir)]
    return np.stack([*(np.where(valid, x, 0) for x in channels), valid.astype("float32")]).astype("float32")


def mgrs_codes(product_id):
    return {f"MGRS-{m}" for m in re.findall(r"_T(\d{2}[A-Z]{3})_", product_id)}


def _day(scene):
    return scene["properties"]["datetime"][:10]


def pick_after(scenes, codes, scene_time):
    same = [s for s in scenes if s["properties"].get("grid:code") in codes and _day(s) == scene_time[:10]
            and scene_candidates.usable(s)]
    return same[0] if same else None


def pick_before(scenes, grid_code, fire_date):
    fire = date.fromisoformat(fire_date)
    lo, hi = (fire - timedelta(days=BEFORE_DAYS)).isoformat(), (fire - timedelta(days=1)).isoformat()
    ok = [s for s in scenes if s["properties"].get("grid:code") == grid_code and lo <= _day(s) <= hi
          and scene_candidates.usable(s)]
    return max(ok, key=_day) if ok else None


def read_window(src, lat, lng, nearest):
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.vrt import WarpedVRT
    from rasterio.windows import from_bounds

    src = str(src)
    if src.startswith("http") and not src.startswith(COG_HOST):
        raise ValueError("Unexpected raster host")
    how = Resampling.nearest if nearest else Resampling.bilinear
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"), rasterio.open(src) as ds:
        with WarpedVRT(ds, crs="EPSG:4326", resampling=how) as vrt:
            win = from_bounds(lng - WINDOW_DEG, lat - WINDOW_DEG, lng + WINDOW_DEG, lat + WINDOW_DEG, vrt.transform)
            return vrt.read(1, window=win, out_shape=(WINDOW_PX, WINDOW_PX), resampling=how)


def tile_chips(row, root, search=sentinel_change.search, reader=read_window):
    tid = f"burn2scar:{row['tile_id']}"
    lat, lng = float(row["lat"]), float(row["lon"])
    fire = date.fromisoformat(row["fire_date"])
    scenes = search(lat, lng, (fire - timedelta(days=BEFORE_DAYS)).isoformat(), row["scene_time"][:10])
    after = pick_after(scenes, mgrs_codes(row["product_id"]), row["scene_time"])
    if after is None:
        return [], [{"id": tid, "reason": "no L2A after scene"}]
    before = pick_before(scenes, after["properties"]["grid:code"], row["fire_date"])
    if before is None:
        return [], [{"id": tid, "reason": "no real before scene"}]
    band = lambda s, k: reader(s["assets"][k]["href"], lat, lng, k == "scl")
    bnir, bswir, bscl = (band(before, k) for k in ("nir08", "swir22", "scl"))
    anir, aswir, ascl = (band(after, k) for k in ("nir08", "swir22", "scl"))
    m = reader(Path(root) / row["mask_path"], lat, lng, True)
    valid = (np.isin(bscl, list(sentinel_change.VALID_SCL)) & np.isin(ascl, list(sentinel_change.VALID_SCL))
             & (bnir > 0) & (bswir > 0) & (anir > 0) & (aswir > 0))
    chips, dropped = [], []
    parts = [cut(x) for x in (bnir, bswir, anir, aswir, valid, m)]
    for i, origin in enumerate(OFFSETS):
        bn, bs, an, as_, v, mk = (p[i] for p in parts)
        value, reason = label(mk, v, row["fire_dnbr_flag"])
        if reason:
            dropped.append({"id": f"{tid}#{origin[0]}-{origin[1]}", "reason": reason})
            continue
        ok = v & ~np.isin(mk, list(HIDDEN))
        chips.append({"chip": stack(bn, bs, an, as_, ok), "label": value, "origin": origin,
                      "after_id": after["id"], "before_id": before["id"]})
    return chips, dropped
