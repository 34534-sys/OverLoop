"""Fusion features for one place at one moment, from signals strictly before the cutoff.

The cutoff is the moment a decision was made (case opened / inspection), so nothing learned
from the inspection itself leaks into the features.
"""

from datetime import timedelta

from . import timeparse


# Signal kinds that become fusion features (hotspots have their own above).
FUSION_KINDS = ("report", "document", "satellite_change", "air_anomaly")


def _day(iso):
    return timeparse.parse(iso).astimezone().date()


def at(signals, cutoff, window_days=90):
    start = cutoff - timedelta(days=window_days)
    seen, rows = set(), []
    for s in signals:
        t = timeparse.parse(s["occurred_at"])
        if not (start <= t < cutoff):
            continue
        available = s.get("available_at")
        if available and timeparse.parse(available) >= cutoff:
            continue
        key = (s["kind"], s.get("source_ref") or (s["occurred_at"], s.get("distance_m")))
        if key in seen:
            continue
        seen.add(key)
        rows.append(s)
    hot = [s for s in rows if s["kind"] == "hotspot"]
    dists = [s["distance_m"] for s in hot if s.get("distance_m") is not None and s["distance_m"] >= 0]
    f = {
        "hotspot_days_90": len({_day(s["occurred_at"]) for s in hot}),
        "hotspot_night_days_90": len({_day(s["occurred_at"]) for s in hot if s.get("night")}),
        "hotspot_min_distance_m": min(dists) if dists else -1,
    }
    # Kinds the radar no longer produces (the old lot kinds weight_gap, stuck_lot, license_mismatch)
    # may still sit in older exports: they are ignored, so old and new exports give the same columns.
    for kind in FUSION_KINDS:
        ks = [s for s in rows if s["kind"] == kind]
        f[f"{kind}_count_90"] = len(ks)
        f[f"{kind}_max_strength"] = max((float(s.get("strength", 0)) for s in ks), default=0.0)
    return f
