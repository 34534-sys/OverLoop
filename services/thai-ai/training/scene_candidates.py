"""Find Sentinel-2 before/after scene pairs around documented events, for people to label.

python3 -m training.scene_candidates --sites candidates.csv --out scene-queue.jsonl

candidates.csv columns: site_id, lat, lng, event_date (YYYY-MM-DD), source_kind, source_url
- source_kind: diw_document (an official DIW/PCD report of a confirmed site), gistda_burnt_area
  (a GISTDA burnt-area polygon centroid) or officer (an Over-Loop officer's note).
- Every row needs a source_url: the document or record the place and date came from.

Scenes come from Earth Search (AWS Open Data, no key). The output is a labelling queue: for
each site, one cloud-filtered pair on the same tile with the "before" scene before the event
and the "after" scene on or after it. It is not evidence of dumping or burning. A person
looks at each pair (sentinel_change.py makes the reviewable signal and previews) and labels
the visible change; only those human labels can enter training.
"""

import argparse
import csv
import json
import sys
from datetime import date, timedelta
from pathlib import Path

from . import timeparse

SOURCE_KINDS = ("diw_document", "gistda_burnt_area", "officer")
THAILAND = (5.5, 20.6, 97.3, 105.7)  # lat min, lat max, lng min, lng max
MAX_CLOUD = 30
BEFORE_DAYS, AFTER_DAYS = 60, 45


def usable(scene):
    p, a = scene.get("properties", {}), scene.get("assets", {})
    return p.get("eo:cloud_cover", 100) <= MAX_CLOUD and all(k in a for k in ("nir08", "swir22", "scl"))


def bracket(scenes, event_date):
    """Latest usable scene before the event and earliest on/after it, on the same tile."""
    event = date.fromisoformat(event_date)
    good = sorted((s for s in scenes if usable(s)), key=lambda s: s["properties"]["datetime"])
    best = None
    for before in good:
        b = timeparse.parse(before["properties"]["datetime"]).date()
        if b >= event:
            continue
        for after in good:
            a = timeparse.parse(after["properties"]["datetime"]).date()
            if a < event or after["properties"].get("grid:code") != before["properties"].get("grid:code"):
                continue
            gap = (a - b).days
            if best is None or gap < best[0]:
                best = (gap, before, after)
            break  # the earliest after-scene on this tile is the closest for this before-scene
    return None if best is None else (best[1], best[2])


def load(path):
    rows = []
    with open(path, encoding="utf-8", newline="") as fh:
        for n, r in enumerate(csv.DictReader(fh), 2):
            if not (r.get("source_url") or "").strip():
                raise ValueError(f"line {n}: source_url is required")
            if r.get("source_kind") not in SOURCE_KINDS:
                raise ValueError(f"line {n}: source_kind must be one of {', '.join(SOURCE_KINDS)}")
            try:
                date.fromisoformat(r["event_date"])
            except (ValueError, KeyError):
                raise ValueError(f"line {n}: event_date must be YYYY-MM-DD") from None
            lat, lng = float(r["lat"]), float(r["lng"])
            if not (THAILAND[0] <= lat <= THAILAND[1] and THAILAND[2] <= lng <= THAILAND[3]):
                raise ValueError(f"line {n}: coordinates are outside Thailand")
            rows.append({"site_id": r["site_id"].strip(), "lat": lat, "lng": lng, "event_date": r["event_date"],
                         "source_kind": r["source_kind"], "source_url": r["source_url"].strip()})
    return rows


def build(rows, search):
    queue, skipped = [], []
    for r in rows:
        event = date.fromisoformat(r["event_date"])
        start, end = (event - timedelta(days=BEFORE_DAYS)).isoformat(), (event + timedelta(days=AFTER_DAYS)).isoformat()
        pair = bracket(search(r["lat"], r["lng"], start, end), r["event_date"])
        if pair is None:
            skipped.append({"site_id": r["site_id"], "reason": "no cloud-filtered pair around the event on one tile"})
            continue
        before, after = pair
        b, a = before["properties"]["datetime"][:10], after["properties"]["datetime"][:10]
        queue.append({**r, "before_id": before["id"], "after_id": after["id"], "before_date": b, "after_date": a,
                      "tile": before["properties"].get("grid:code"), "status": "needs_human_label",
                      "next_step": f"python3 sentinel_change.py --lat {r['lat']} --lng {r['lng']} "
                                   f"--start {b} --end {a} --previews"})
    return queue, skipped


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--sites", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    try:
        rows = load(a.sites)
    except (OSError, ValueError) as exc:
        print(f"อ่านไฟล์จุดไม่ได้: {exc}", file=sys.stderr)
        return 2
    from sentinel_change import search  # network: Earth Search STAC (no key)

    queue, skipped = build(rows, lambda lat, lng, s, e: search(lat, lng, s, e))
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8") as fh:
        for q in queue:
            fh.write(json.dumps(q, ensure_ascii=False) + "\n")
    print(json.dumps({"queued": len(queue), "skipped": skipped, "out": str(out)}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
