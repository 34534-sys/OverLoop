"""Cell-day dataset from NASA FIRMS VIIRS 375 m hotspots: does this heat look like a persistent industrial source?

python3 -m training.hotspot_dataset --firms ~/Documents/overloop-data/hotspots/firms \
  --facilities ../api/internal/facilities/facilities.json.gz --out ~/Documents/overloop-data/hotspots/hotspot-v1

A sample is one ~550 m cell (the API's radar_cell, 0.005°) on one Bangkok-local day with at least one
detection. Its label is NASA's own `type`: 1 when the cell-day's detections are type 2 ("other static
land source", persistent non-vegetation heat), 0 when they are type 0 (presumed vegetation fire).
Cell-days holding both types are dropped. Offshore (type 3) and low-confidence detections are dropped
everywhere, because the API never stores them, so the history the model sees is the history it will
get in the app.

Features use only what exists at that moment in the app's own hotspot table: the day's detections and
the same cell plus its ~1 km neighbourhood over the previous 90 days, the month, and the nearest DIW
waste facility licensed by that year. NASA assigns type 2 from whole-archive persistence, so a
whole-archive or future feature would leak the label; none is used.

Type 2 means "industrial-like heat signature", not illegal burning.
"""

import argparse
import gzip
import hashlib
import json
import math
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np

CELL = 0.005
NEIGH = 2  # cells on each side: a 5x5 block of ~550 m cells, ~1.1 km either way
WINDOW = 90
MAX_HISTORY = 32
STEPS = MAX_HISTORY + 1
TZ_HOURS = 7
BLOCK_CELLS = 100  # 0.5° blocks for the place split
PART_FRACTIONS = (("train", 0.70), ("val", 0.85), ("test", 1.0))
YEARS = {"train": lambda y: y <= 2022, "val": lambda y: y == 2023, "test": lambda y: y in (2024, 2025)}
PARTS = ("train", "val", "test", "test_valblocks")
# Supplementary held-out set: val blocks in the test years. Never trained on, but its places were seen
# during model selection, so it is reported next to (never instead of) the strict test split.
EXTRA = {"test_valblocks": ("val", lambda y: y in (2024, 2025))}
DEFAULT_SEED = "overloop-hotspot-v1"
DEFAULT_NEG_RATIO = 20
FAC_CAP_KM = 100.0
FAC_TYPES = ("101", "105", "106")

CURRENT = ["cur_n", "cur_frp_sum", "cur_frp_max", "cur_frp_mean", "cur_night_share", "cur_high_share",
           "cur_hour_sin", "cur_hour_cos", "nbr_today_n", "nbr_today_cells"]
OWN = ["own_days_90", "own_n_90", "own_days_30", "own_days_since", "own_frp_mean_90", "own_frp_max_90",
       "own_night_share_90"]
NB = ["nb_days_90", "nb_n_90", "nb_days_30", "nb_days_since", "nb_frp_mean_90", "nb_night_share_90", "nb_cells_90"]
HISTORY_FEATURES = CURRENT + OWN + NB
STATIC_FEATURES = ["month_sin", "month_cos", "fac_km", "fac_101", "fac_105", "fac_106", "fac_n_5km"]
APP_FEATURES = HISTORY_FEATURES + STATIC_FEATURES
# VIIRS fields the API does not store yet (bright_ti4/ti5, scan, track): an ablation only.
BRIGHT_FEATURES = ["ti4_max", "ti4_mean", "ti5_mean", "ti45_mean", "ti45_max", "scan_mean", "track_mean"]
FULL_FEATURES = APP_FEATURES + BRIGHT_FEATURES

STEP_DYNAMIC = ["offset", "log_n", "log_frp_sum", "log_frp_max", "night_share", "high_share", "own_share",
                "cells", "current"]
STEP_STATIC = ["month_sin", "month_cos", "fac_km_log", "fac_101", "fac_105", "fac_106"]
STEP_FEATURES = STEP_DYNAMIC + STEP_STATIC

LABELS_TH = {
    "cur_n": "จำนวนจุดความร้อนในวันนั้น", "cur_frp_sum": "พลังงานความร้อนรวมในวันนั้น",
    "cur_frp_max": "พลังงานความร้อนสูงสุดในวันนั้น", "cur_frp_mean": "พลังงานความร้อนเฉลี่ยในวันนั้น",
    "cur_night_share": "สัดส่วนจุดที่พบตอนกลางคืน", "cur_high_share": "สัดส่วนจุดความเชื่อมั่นสูง",
    "cur_hour_sin": "เวลาที่ดาวเทียมผ่าน", "cur_hour_cos": "เวลาที่ดาวเทียมผ่าน",
    "nbr_today_n": "จุดความร้อนรอบ ๆ ในวันเดียวกัน", "nbr_today_cells": "จำนวนช่องรอบ ๆ ที่ร้อนในวันเดียวกัน",
    "own_days_90": "จำนวนวันที่ช่องเดิมร้อนใน 90 วันก่อน", "own_n_90": "จำนวนจุดในช่องเดิม 90 วันก่อน",
    "own_days_30": "จำนวนวันที่ช่องเดิมร้อนใน 30 วันก่อน", "own_days_since": "จำนวนวันนับจากครั้งก่อนในช่องเดิม",
    "own_frp_mean_90": "พลังงานเฉลี่ยในช่องเดิม 90 วันก่อน", "own_frp_max_90": "พลังงานสูงสุดในช่องเดิม 90 วันก่อน",
    "own_night_share_90": "สัดส่วนกลางคืนในช่องเดิม 90 วันก่อน",
    "nb_days_90": "จำนวนวันที่รัศมี 1 กม. ร้อนใน 90 วันก่อน", "nb_n_90": "จำนวนจุดในรัศมี 1 กม. 90 วันก่อน",
    "nb_days_30": "จำนวนวันที่รัศมี 1 กม. ร้อนใน 30 วันก่อน", "nb_days_since": "จำนวนวันนับจากครั้งก่อนในรัศมี 1 กม.",
    "nb_frp_mean_90": "พลังงานเฉลี่ยในรัศมี 1 กม. 90 วันก่อน", "nb_night_share_90": "สัดส่วนกลางคืนในรัศมี 1 กม. 90 วันก่อน",
    "nb_cells_90": "จำนวนช่องที่เคยร้อนในรัศมี 1 กม.", "month_sin": "ฤดูกาล", "month_cos": "ฤดูกาล",
    "fac_km": "ระยะถึงโรงงานจัดการของเสียที่ใกล้ที่สุด (พิกัดระดับตำบล)", "fac_101": "โรงงานใกล้สุดเป็นประเภท 101",
    "fac_105": "โรงงานใกล้สุดเป็นประเภท 105", "fac_106": "โรงงานใกล้สุดเป็นประเภท 106",
    "fac_n_5km": "จำนวนโรงงานจัดการของเสียใน 5 กม.",
    "ti4_max": "อุณหภูมิความสว่าง I4 สูงสุด", "ti4_mean": "อุณหภูมิความสว่าง I4 เฉลี่ย", "ti5_mean": "อุณหภูมิความสว่าง I5 เฉลี่ย",
    "ti45_mean": "ผลต่าง I4−I5 เฉลี่ย", "ti45_max": "ผลต่าง I4−I5 สูงสุด", "scan_mean": "ขนาดพิกเซล (scan)",
    "track_mean": "ขนาดพิกเซล (track)",
}


def cell_index(x):
    """Postgres radar_cell: round(x / 0.005) half away from zero."""
    v = np.asarray(x, dtype=float) / CELL
    out = np.sign(v) * np.floor(np.abs(v) + 0.5 + 1e-9)
    return out.astype(np.int64) if out.ndim else int(out)


EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def local_day_hour(acq_date, acq_time):
    t = datetime.strptime(f"{acq_date} {int(acq_time):04d}", "%Y-%m-%d %H%M").replace(tzinfo=timezone.utc)
    return _day_hour(t)


def _day_hour(t_utc):
    local = t_utc + timedelta(hours=TZ_HOURS)
    return (local.date() - EPOCH.date()).days, local.hour + local.minute / 60


def day_year_month(days):
    d = np.datetime64("1970-01-01") + np.asarray(days).astype("timedelta64[D]")
    year = d.astype("datetime64[Y]").astype(int) + 1970
    month = d.astype("datetime64[M]").astype(int) % 12 + 1
    return year, month


def _hash_unit(*parts):
    h = hashlib.sha256(":".join(str(p) for p in parts).encode()).digest()
    return int.from_bytes(h[:8], "big") / 2 ** 64


def block_part(bi, bj, seed=DEFAULT_SEED):
    u = _hash_unit(seed, bi, bj)
    for part, upper in PART_FRACTIONS:
        if u < upper:
            return part
    return "test"


def split_for(block, year):
    if YEARS[block](int(year)):
        return block
    for name, (b, rule) in EXTRA.items():
        if block == b and rule(int(year)):
            return name
    return None


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


class HistoryIndex:
    """Per-cell, per-day detection aggregates, built from the archive or from the API's hotspot rows."""

    def __init__(self, ci, cj, day, frp, night, high, hour):
        import pandas as pd

        frp = np.nan_to_num(np.asarray(frp, dtype=float))
        rad = 2 * np.pi * np.asarray(hour, dtype=float) / 24
        df = pd.DataFrame({"ci": ci, "cj": cj, "day": day, "n": 1, "frp": frp, "frp_max": frp,
                           "night": np.asarray(night, dtype=float), "high": np.asarray(high, dtype=float),
                           "hs": np.sin(rad), "hc": np.cos(rad)})
        g = df.groupby(["ci", "cj", "day"], sort=True).agg(
            n=("n", "sum"), frp=("frp", "sum"), frp_max=("frp_max", "max"), night=("night", "sum"),
            high=("high", "sum"), hs=("hs", "sum"), hc=("hc", "sum")).reset_index()
        self.cells = {}
        keys = g[["ci", "cj"]].to_numpy()
        cols = g[["day", "n", "frp", "frp_max", "night", "high", "hs", "hc"]].to_numpy(dtype=float)
        if len(keys):
            change = np.flatnonzero(np.any(keys[1:] != keys[:-1], axis=1)) + 1
            starts = np.concatenate([[0], change])
            ends = np.concatenate([change, [len(keys)]])
            for s, e in zip(starts, ends):
                self.cells[(int(keys[s, 0]), int(keys[s, 1]))] = cols[s:e].T.copy()

    def features(self, ci, cj, day):
        """(HISTORY_FEATURES vector, dynamic sequence (STEPS, len(STEP_DYNAMIC)), steps used)."""
        chunks = []
        for di in range(-NEIGH, NEIGH + 1):
            for dj in range(-NEIGH, NEIGH + 1):
                a = self.cells.get((ci + di, cj + dj))
                if a is None:
                    continue
                lo = np.searchsorted(a[0], day - WINDOW, "left")
                hi = np.searchsorted(a[0], day, "right")
                if hi > lo:
                    own = np.full(hi - lo, di == 0 and dj == 0)
                    cid = np.full(hi - lo, len(chunks))
                    chunks.append(np.vstack([a[:, lo:hi], own[None], cid[None]]))
        seq = np.zeros((STEPS, len(STEP_DYNAMIC)), dtype=np.float32)
        f = dict.fromkeys(HISTORY_FEATURES, 0.0)
        f["own_days_since"] = f["nb_days_since"] = WINDOW + 1
        if not chunks:
            return np.array([f[k] for k in HISTORY_FEATURES], dtype=float), seq, 0
        m = np.hstack(chunks)
        d, n, frp, fmax, night, high, hs, hc, own, cid = m
        own = own.astype(bool)
        cur, past = d == day, d < day
        c = cur & own
        if c.any():
            cn = n[c].sum()
            f.update(cur_n=cn, cur_frp_sum=frp[c].sum(), cur_frp_max=fmax[c].max(), cur_frp_mean=frp[c].sum() / cn,
                     cur_night_share=night[c].sum() / cn, cur_high_share=high[c].sum() / cn,
                     cur_hour_sin=hs[c].sum() / cn, cur_hour_cos=hc[c].sum() / cn)
        o = cur & ~own
        f["nbr_today_n"], f["nbr_today_cells"] = n[o].sum(), int(o.sum())
        for prefix, sel in (("own", past & own), ("nb", past)):
            if not sel.any():
                continue
            days = np.unique(d[sel])
            tot = n[sel].sum()
            f[f"{prefix}_days_90"] = len(days)
            f[f"{prefix}_n_90"] = tot
            f[f"{prefix}_days_30"] = int((days >= day - 30).sum())
            f[f"{prefix}_days_since"] = day - days.max()
            f[f"{prefix}_frp_mean_90"] = frp[sel].sum() / tot
            f[f"{prefix}_night_share_90"] = night[sel].sum() / tot
            if prefix == "own":
                f["own_frp_max_90"] = fmax[sel].max()
        if past.any():
            f["nb_cells_90"] = len(np.unique(cid[past]))
        days, inv = np.unique(d, return_inverse=True)
        k = len(days)
        sn = np.bincount(inv, n, k)
        agg = {"n": sn, "frp": np.bincount(inv, frp, k), "night": np.bincount(inv, night, k),
               "high": np.bincount(inv, high, k), "own": np.bincount(inv, n * own, k),
               "cells": np.bincount(inv, minlength=k).astype(float)}  # one row per cell-day
        fm = np.zeros(k)
        np.maximum.at(fm, inv, fmax)
        hist = np.flatnonzero(days < day)[-MAX_HISTORY:]
        keep = np.concatenate([hist, np.flatnonzero(days == day)])
        for s, i in enumerate(keep):
            seq[s] = [(day - days[i]) / WINDOW, math.log1p(sn[i]), math.log1p(agg["frp"][i]), math.log1p(fm[i]),
                      agg["night"][i] / sn[i], agg["high"][i] / sn[i], agg["own"][i] / sn[i],
                      agg["cells"][i] / (2 * NEIGH + 1) ** 2, float(days[i] == day)]
        return np.array([f[k_] for k_ in HISTORY_FEATURES], dtype=float), seq, len(keep)


class Facilities:
    """DIW types 101/105/106. Coordinates are sub-district centroids, so distances are coarse (km scale)."""

    def __init__(self, path):
        with gzip.open(path, "rt", encoding="utf-8") as fh:
            rows = json.load(fh)["facilities"]
        rows = [r for r in rows if r.get("lat") is not None and r.get("type_code") in FAC_TYPES]
        self.lat = np.array([r["lat"] for r in rows], dtype=float)
        self.lng = np.array([r["lng"] for r in rows], dtype=float)
        self.type = np.array([FAC_TYPES.index(r["type_code"]) for r in rows])
        self.year = np.array([(r.get("licensed_year_be") or 2400) - 543 for r in rows])
        self.sha256 = sha256(path)
        self.source_date = None

    def nearest(self, lat, lng, year):
        lat, lng, year = (np.asarray(v) for v in (lat, lng, year))
        km = np.full(len(lat), FAC_CAP_KM)
        onehot = np.zeros((len(lat), len(FAC_TYPES)))
        n5 = np.zeros(len(lat))
        for y in np.unique(year):
            fsel = self.year <= y
            if not fsel.any():
                continue
            flat, flng, ftype = self.lat[fsel], self.lng[fsel], self.type[fsel]
            idx = np.flatnonzero(year == y)
            for s in range(0, len(idx), 4096):
                part = idx[s:s + 4096]
                dy = (lat[part, None] - flat[None]) * 110.57
                dx = (lng[part, None] - flng[None]) * 111.32 * np.cos(np.radians(lat[part, None]))
                dist = np.hypot(dx, dy)
                j = dist.argmin(1)
                km[part] = np.minimum(dist[np.arange(len(part)), j], FAC_CAP_KM)
                onehot[part] = 0
                onehot[part, ftype[j]] = 1
                n5[part] = (dist <= 5).sum(1)
        return km, onehot, n5


def static_features(days, lat, lng, facilities):
    year, _ = day_year_month(days)
    if facilities is None:
        km, onehot, n5 = np.full(len(days), FAC_CAP_KM), np.zeros((len(days), 3)), np.zeros(len(days))
    else:
        km, onehot, n5 = facilities.nearest(lat, lng, year)
    return static_from(days, km, onehot, n5)


def static_from(days, km, onehot, n5):
    _, month = day_year_month(days)
    ang = 2 * np.pi * (month - 1) / 12
    km = np.minimum(np.asarray(km, dtype=float), FAC_CAP_KM)
    x = np.column_stack([np.sin(ang), np.cos(ang), km, onehot, n5])
    step = np.column_stack([np.sin(ang), np.cos(ang), np.log1p(km) / 5, onehot]).astype(np.float32)
    return x, step


def full_sequence(seq_dyn, n, step_static):
    seq = np.zeros((STEPS, len(STEP_FEATURES)), dtype=np.float32)
    seq[:, :len(STEP_DYNAMIC)] = seq_dyn
    seq[:n, len(STEP_DYNAMIC):] = step_static
    return seq


def _parse_time(value):
    return datetime.fromisoformat(str(value).replace("Z", "+00:00")).astimezone(timezone.utc)


def sequence_from_rows(rows, facilities=None):
    """Sequence for the latest nearby detection among API hotspot rows (already cut at the case's opening).

    Rows come from the training export: `cell_di`/`cell_dj` (radar cell relative to the site's cell, so
    no coordinates leave the API), `acquired_at`, `confidence`, `frp`, `night`, `distance_m` to the site,
    and the nearest listed facility (`facility_m`, `facility_type`, `facilities_5km`). Rows with
    `lat`/`lng` instead are placed with `facilities`. The anchor is the latest row within 1 km of the
    site (any row when distances are absent); its 5x5-cell neighbourhood gives the history.
    Returns (seq (STEPS, len(STEP_FEATURES)), steps used, anchor) or (zeros, 0, None) without one.
    """
    empty = np.zeros((STEPS, len(STEP_FEATURES)), dtype=np.float32), 0, None
    if not rows:
        return empty
    relative = all("cell_di" in r for r in rows)
    if relative:
        ci = np.array([int(r["cell_di"]) for r in rows], dtype=np.int64)
        cj = np.array([int(r["cell_dj"]) for r in rows], dtype=np.int64)
    else:
        ci = cell_index(np.array([float(r["lat"]) for r in rows]))
        cj = cell_index(np.array([float(r["lng"]) for r in rows]))
    times = [_parse_time(r["acquired_at"]) for r in rows]
    dh = [_day_hour(t) for t in times]
    near = [i for i, r in enumerate(rows) if r.get("distance_m") is None or float(r["distance_m"]) <= 1000]
    if not near:
        return empty
    idx = HistoryIndex(ci, cj, np.array([d for d, _ in dh]), [r.get("frp") or 0.0 for r in rows],
                       [bool(r.get("night")) for r in rows], [r.get("confidence") in ("high", "h") for r in rows],
                       [h for _, h in dh])
    a = max(near, key=lambda i: times[i])
    day = dh[a][0]
    _, seq_dyn, n = idx.features(int(ci[a]), int(cj[a]), day)
    if relative:
        r = rows[a]
        km = FAC_CAP_KM if r.get("facility_m") is None else float(r["facility_m"]) / 1000
        onehot = np.zeros((1, len(FAC_TYPES)))
        if r.get("facility_type") in FAC_TYPES:
            onehot[0, FAC_TYPES.index(r["facility_type"])] = 1
        _, step = static_from(np.array([day]), [km], onehot, [float(r.get("facilities_5km") or 0)])
    else:
        _, step = static_features(np.array([day]), ci[a:a + 1] * CELL, cj[a:a + 1] * CELL, facilities)
    return full_sequence(seq_dyn, n, step[0]), n, {"ci": int(ci[a]), "cj": int(cj[a]), "day": day}


def load_firms(firms_dir):
    import pandas as pd

    paths = sorted(Path(firms_dir).expanduser().glob("viirs-snpp_*_Thailand.csv"))
    if not paths:
        raise ValueError(f"ไม่พบไฟล์ viirs-snpp_<ปี>_Thailand.csv ใน {firms_dir}")
    frames, sources = [], []
    for p in paths:
        df = pd.read_csv(p, dtype={"acq_time": str, "confidence": str})
        sources.append({"file": p.name, "sha256": sha256(p), "rows": int(len(df)),
                        "url": f"https://firms.modaps.eosdis.nasa.gov/data/country/viirs-snpp/{p.name.split('_')[1]}/{p.name}"})
        frames.append(df)
    return pd.concat(frames, ignore_index=True), sources


def build(firms_dir, facilities_path, out, seed=DEFAULT_SEED, neg_ratio=DEFAULT_NEG_RATIO, part_of=None):
    import pandas as pd

    part_of = part_of or (lambda bi, bj: block_part(bi, bj, seed))
    df, sources = load_firms(firms_dir)
    dropped = {"offshore": int((df["type"] == 3).sum())}
    df = df[df["type"] != 3]
    low = df["confidence"].str.lower().isin(["l", "low"])
    dropped["low_confidence"] = int(low.sum())
    df = df[~low & df["type"].isin([0, 2])].reset_index(drop=True)
    t = pd.to_datetime(df["acq_date"]) + pd.to_timedelta(df["acq_time"].astype(int) // 100, "h") \
        + pd.to_timedelta(df["acq_time"].astype(int) % 100, "m") + pd.Timedelta(hours=TZ_HOURS)
    df["day"] = (t.dt.normalize() - pd.Timestamp("1970-01-01")).dt.days.astype(np.int64)
    df["hour"] = t.dt.hour + t.dt.minute / 60
    df["ci"], df["cj"] = cell_index(df["latitude"].to_numpy()), cell_index(df["longitude"].to_numpy())
    df["night"] = df["daynight"].eq("N")
    df["high"] = df["confidence"].str.lower().isin(["h", "high"])
    index = HistoryIndex(df["ci"].to_numpy(), df["cj"].to_numpy(), df["day"].to_numpy(), df["frp"].to_numpy(),
                         df["night"].to_numpy(), df["high"].to_numpy(), df["hour"].to_numpy())
    df["d45"] = df["bright_ti4"] - df["bright_ti5"]
    df["is0"], df["is2"] = (df["type"] == 0).astype(int), (df["type"] == 2).astype(int)
    cd = df.groupby(["ci", "cj", "day"], sort=True).agg(
        n0=("is0", "sum"), n2=("is2", "sum"),
        ti4_max=("bright_ti4", "max"), ti4_mean=("bright_ti4", "mean"), ti5_mean=("bright_ti5", "mean"),
        ti45_mean=("d45", "mean"), ti45_max=("d45", "max"), scan_mean=("scan", "mean"),
        track_mean=("track", "mean")).reset_index()
    mixed = (cd["n0"] > 0) & (cd["n2"] > 0)
    dropped["mixed_cell_days"] = int(mixed.sum())
    cd = cd[~mixed]
    first_day = int(df["day"].min())
    warm = cd["day"] < first_day + WINDOW
    dropped["history_warmup_cell_days"] = int(warm.sum())
    cd = cd[~warm].reset_index(drop=True)
    cd["y"] = (cd["n2"] > 0).astype(np.int8)
    year, _ = day_year_month(cd["day"].to_numpy())
    blocks = {}
    parts = []
    for bi, bj, y in zip(cd["ci"].to_numpy() // BLOCK_CELLS, cd["cj"].to_numpy() // BLOCK_CELLS, year):
        key = (int(bi), int(bj))
        if key not in blocks:
            blocks[key] = part_of(*key)
        parts.append(split_for(blocks[key], y))
    cd["split"] = parts
    natural = _counts(cd[cd["split"].notna()])
    dropped["outside_split_years"] = int(cd["split"].isna().sum())
    cd = cd[cd["split"].notna()].reset_index(drop=True)
    rng = np.random.default_rng(int(hashlib.sha256(str(seed).encode()).hexdigest()[:8], 16))
    if neg_ratio:
        tr_neg = np.flatnonzero((cd["split"] == "train") & (cd["y"] == 0))
        want = int(neg_ratio * ((cd["split"] == "train") & (cd["y"] == 1)).sum())
        if want < len(tr_neg):
            drop = rng.choice(tr_neg, len(tr_neg) - want, replace=False)
            cd = cd.drop(index=drop).reset_index(drop=True)
    n = len(cd)
    x_hist = np.zeros((n, len(HISTORY_FEATURES)))
    seq_dyn = np.zeros((n, STEPS, len(STEP_DYNAMIC)), dtype=np.float32)
    seq_len = np.zeros(n, dtype=np.int8)
    for i, (ci, cj, day) in enumerate(zip(cd["ci"].to_numpy(), cd["cj"].to_numpy(), cd["day"].to_numpy())):
        x_hist[i], seq_dyn[i], seq_len[i] = index.features(int(ci), int(cj), int(day))
    facilities = Facilities(facilities_path)
    x_static, step_static = static_features(cd["day"].to_numpy(), cd["ci"].to_numpy() * CELL,
                                            cd["cj"].to_numpy() * CELL, facilities)
    seq = np.zeros((n, STEPS, len(STEP_FEATURES)), dtype=np.float32)
    seq[:, :, :len(STEP_DYNAMIC)] = seq_dyn
    valid = np.arange(STEPS)[None, :] < seq_len[:, None]
    seq[:, :, len(STEP_DYNAMIC):] = step_static[:, None, :] * valid[:, :, None]
    x_app = np.hstack([x_hist, x_static]).astype(np.float32)
    x_full = np.hstack([x_app, cd[BRIGHT_FEATURES].to_numpy()]).astype(np.float32)
    out = Path(out).expanduser()
    out.mkdir(parents=True, exist_ok=True)
    npz = out / "hotspot_dataset.npz"
    np.savez_compressed(npz, x_app=x_app, x_full=x_full, seq=seq, seq_len=seq_len, y=cd["y"].to_numpy(),
                        split=np.array([PARTS.index(s) for s in cd["split"]], dtype=np.int8),
                        day=cd["day"].to_numpy().astype(np.int32), ci=cd["ci"].to_numpy().astype(np.int32),
                        cj=cd["cj"].to_numpy().astype(np.int32))
    block_counts = {p: sum(1 for v in blocks.values() if v == p) for p in PARTS}
    manifest = {
        "dataset": "overloop-hotspot-types-v1", "created_at": datetime.now(timezone.utc).isoformat(),
        "source": "NASA FIRMS VIIRS S-NPP 375 m active fire, country yearly archive (Thailand)",
        "acknowledgement": "We acknowledge the use of data and imagery from NASA's Fire Information for Resource "
                           "Management System (FIRMS) (https://earthdata.nasa.gov/firms), part of NASA's Earth Science "
                           "Data and Information System (ESDIS).",
        "sources": sources,
        "facilities": {"path": str(facilities_path), "sha256": facilities.sha256,
                       "note": "DIW types 101/105/106 at sub-district centroids; snapshot register, filtered by licence year"},
        "label": {"1": "all the cell-day's detections are type 2 (other static land source)",
                  "0": "all are type 0 (presumed vegetation fire)",
                  "mixed": "cell-days with both types are dropped (ambiguous)",
                  "meaning": "industrial-like persistent heat signature; not proof of illegal burning"},
        "rules": {"cell_deg": CELL, "cell": "API radar_cell (round(lat/0.005), round(lng/0.005))",
                  "day": "Bangkok local date (UTC+7)", "neighbourhood_cells": NEIGH, "window_days": WINDOW,
                  "max_history_steps": MAX_HISTORY, "history": "previous 90 days only, never the future",
                  "dropped_detections": "type 3 offshore; confidence low (the API never stores them)",
                  "block_deg": BLOCK_CELLS * CELL, "split_seed": seed, "part_fractions": dict(PART_FRACTIONS),
                  "years": {"train": "<=2022", "val": "2023", "test": "2024-2025",
                            "test_valblocks": "2024-2025 in val blocks (supplementary)"},
                  "train_negative_ratio": neg_ratio, "val_test": "natural class balance"},
        "dropped": dropped, "blocks": block_counts,
        "counts_natural": natural, "counts": _counts(cd), "positive_blocks": positive_blocks(cd),
        "features": {"app": APP_FEATURES, "full": FULL_FEATURES, "step": STEP_FEATURES},
        "npz": npz.name, "npz_sha256": sha256(npz),
    }
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return manifest


def _counts(cd):
    return {p: {"0": int(((cd["split"] == p) & (cd["y"] == 0)).sum()), "1": int(((cd["split"] == p) & (cd["y"] == 1)).sum())}
            for p in PARTS}


def positive_blocks(cd):
    pos = cd[cd["y"] == 1]
    return {p: int(len({(a // BLOCK_CELLS, b // BLOCK_CELLS) for a, b in zip(pos[pos["split"] == p]["ci"], pos[pos["split"] == p]["cj"])}))
            for p in PARTS}


def load(path):
    path = Path(path).expanduser()
    manifest = json.loads((path / "manifest.json").read_text(encoding="utf-8"))
    npz = path / manifest["npz"]
    if sha256(npz) != manifest["npz_sha256"]:
        raise ValueError("ไฟล์ชุดข้อมูลไม่ตรงกับ npz_sha256 ใน manifest")
    return dict(np.load(npz)), manifest


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--firms", required=True)
    ap.add_argument("--facilities", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--seed", default=DEFAULT_SEED)
    ap.add_argument("--neg-ratio", type=int, default=DEFAULT_NEG_RATIO)
    a = ap.parse_args(argv)
    try:
        manifest = build(a.firms, a.facilities, a.out, a.seed, a.neg_ratio)
    except (OSError, ValueError, KeyError) as exc:
        print(f"สร้างชุดข้อมูลไม่ได้: {exc}", file=sys.stderr)
        return 2
    print(json.dumps({"counts": manifest["counts"], "dropped": manifest["dropped"]}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
