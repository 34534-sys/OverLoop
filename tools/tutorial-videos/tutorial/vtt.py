"""WebVTT captions (Thai) for the <track> element."""
from __future__ import annotations

from typing import List

from .timing import Cue


def stamp(t: float) -> str:
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def render(cues: List[Cue]) -> str:
    parts = ["WEBVTT", ""]
    for c in cues:
        parts += [f"{stamp(c.start)} --> {stamp(c.end)}", c.text, ""]
    return "\n".join(parts)
