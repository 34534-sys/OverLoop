"""Build train/val/test splits from the API's training export without leakage.

- Only reports with training consent and a usable annotation.
- The newest `test_days` are the test set (the model is judged on the future).
- Train and validation are split by site (a cell or facility), so one place is never in both.
- A photo sent twice (same sha256) stays with its first copy's split.
- Older records from sites that appear in the test period are dropped (returned as "dropped").
"""

import random
from datetime import timedelta

from . import timeparse


def moment(value):
    return timeparse.parse(value)


def usable(records):
    return [r for r in records if r.get("training_consent") and (r.get("annotation") or {}).get("quality") == "usable"]


def split(records, test_days=30, val_fraction=0.2, seed=0, require_usable=True):
    eligible = usable(records) if require_usable else records
    rs = sorted(eligible, key=lambda r: r["created_at"])
    if not rs:
        return {"train": [], "val": [], "test": [], "dropped": []}
    newest = max(moment(r["created_at"]) for r in rs)
    cut = newest - timedelta(days=test_days)
    test = [r for r in rs if moment(r["created_at"]) >= cut]
    test_sites = {r["site"] for r in test}
    # Sites seen in the test period stay out of training entirely.
    rest = [r for r in rs if r not in test and r["site"] not in test_sites]
    dropped = [r for r in rs if r not in test and r["site"] in test_sites]
    sites = sorted({r["site"] for r in rest})
    random.Random(seed).shuffle(sites)
    n_val = max(1, round(len(sites) * val_fraction)) if len(sites) > 1 else 0
    val_sites = set(sites[:n_val])
    out = {"train": [r for r in rest if r["site"] not in val_sites], "val": [r for r in rest if r["site"] in val_sites], "test": test}
    # A repeated photo must not move a record across site or time boundaries.
    # Drop cross-split duplicates instead. The test set takes priority because
    # it represents future observations; validation takes priority over train.
    seen = set()
    kept = {"train": [], "val": [], "test": []}
    for name in ("test", "val", "train"):
        for r in out[name]:
            hashes = {p["sha256"] for p in r.get("photos", []) if p.get("sha256")}
            if hashes & seen:
                dropped.append(r)
            else:
                kept[name].append(r)
                seen.update(hashes)
    kept["dropped"] = dropped
    return kept
