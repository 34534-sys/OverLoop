"""How long each step stays on screen, and when its caption shows."""
from __future__ import annotations

from dataclasses import dataclass
from typing import List

from .script import ScriptError

MIN_STEP = 1.2
PAD = 0.4
MAX_CLIP = 150.0


@dataclass
class Cue:
    start: float
    end: float
    text: str


def step_seconds(audio: float) -> float:
    return round(max(audio, MIN_STEP) + PAD, 3)


def total(audio: List[float]) -> float:
    return round(sum(step_seconds(a) for a in audio), 3)


def cues(texts: List[str], audio: List[float]) -> List[Cue]:
    out, t = [], 0.0
    for text, a in zip(texts, audio):
        out.append(Cue(round(t, 3), round(t + a, 3), text))
        t += step_seconds(a)
    return out


def check_length(audio: List[float]) -> None:
    if total(audio) > MAX_CLIP:
        raise ScriptError(f"clip would be {total(audio):.0f} s; keep it under {MAX_CLIP:.0f} s")
