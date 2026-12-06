"""Label schema v1 for the radar.

Three separate things are never mixed:
- VISIBLE: what an officer can see in a photo (what the image model learns).
- OUTCOMES: what an inspection found (ground truth for fusion; never inferred from a photo).
- risk levels: a display band of the score, not a label anyone assigns.
"""

LABEL_VERSION = "1"

VISIBLE = ("smoke", "fire", "waste_pile", "chemical_drums", "ewaste", "truck", "ground_change", "unclear", "none")
QUALITY = ("usable", "blurry", "dark", "unusable")
OUTCOMES = ("confirmed", "not_found", "unknown")

# ESA WorldCover classes, used as a GIS input feature (land cover around the site).
LAND_COVER = {10: "tree", 20: "shrub", 30: "grass", 40: "crop", 50: "built", 60: "bare", 70: "snow",
              80: "water", 90: "wetland", 95: "mangrove", 100: "moss"}

RISK_LEVELS = ("ต่ำมาก", "ต่ำ", "ปานกลาง", "สูง", "สูงมาก")


def validate(a: dict) -> None:
    if a.get("label_version") != LABEL_VERSION:
        raise ValueError("label_version must be " + LABEL_VERSION)
    visible = a.get("visible")
    if not isinstance(visible, list) or any(v not in VISIBLE for v in visible):
        raise ValueError("visible must list items from VISIBLE")
    if ("unclear" in visible or "none" in visible) and len(visible) > 1:
        raise ValueError("unclear/none cannot be combined with other observations")
    if a.get("quality") not in QUALITY:
        raise ValueError("quality must be one of QUALITY")


def incident_target(outcome: str):
    """1 for a confirmed incident, None otherwise.

    not_found is not a negative: cases are chosen because they looked risky, and an inspection
    days later can miss a fire that happened. Unknown stays unknown.
    """
    if outcome not in OUTCOMES:
        raise ValueError(outcome)
    return 1 if outcome == "confirmed" else None


def risk_level(score: float) -> int:
    for level, upper in enumerate((20, 40, 70, 90)):
        if score < upper:
            return level
    return 4
