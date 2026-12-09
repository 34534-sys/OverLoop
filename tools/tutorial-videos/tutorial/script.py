"""Clip scripts: one JSON file per tutorial clip (see docs/superpowers/specs/2026-12-05-tutorial-videos-design.md)."""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

ACTIONS = {"goto", "click", "fill", "select", "upload", "scroll", "wait"}
NEEDS_TARGET = {"click", "fill", "select", "upload"}
TARGET_KEYS = ({"role", "name"}, {"role", "name", "exact"}, {"role"}, {"label"}, {"text"})
LOGINS = {None, "citizen", "officer"}


class ScriptError(ValueError):
    pass


@dataclass
class Step:
    say: str
    do: str
    target: Optional[Dict[str, str]] = None
    value: Optional[str] = None
    path: Optional[str] = None
    files: List[str] = field(default_factory=list)
    highlight: bool = False
    seconds: float = 0.0  # extra wait for "wait" steps


@dataclass
class Clip:
    id: str
    title: str
    login: Optional[str]
    steps: List[Step]


def parse_clip(data: Dict[str, Any]) -> Clip:
    cid = data.get("id", "")
    if not re.fullmatch(r"[a-z][a-z0-9-]{1,30}", str(cid)):
        raise ScriptError(f"bad clip id {cid!r}")
    if data.get("login") not in LOGINS:
        raise ScriptError(f"login must be one of citizen, officer or null, not {data.get('login')!r}")
    raw_steps = data.get("steps") or []
    if not raw_steps:
        raise ScriptError("a clip needs at least one step")
    steps = []
    for i, s in enumerate(raw_steps, 1):
        where = f"{cid} step {i}"
        say, do = str(s.get("say", "")).strip(), s.get("do")
        if not say:
            raise ScriptError(f"{where}: 'say' (the narration) is required")
        if do not in ACTIONS:
            raise ScriptError(f"{where}: unknown action {do!r}")
        target = s.get("target")
        if do in NEEDS_TARGET:
            if not isinstance(target, dict) or set(target) not in TARGET_KEYS:
                raise ScriptError(f"{where}: {do} needs a target {{role, name}}, {{label}} or {{text}}")
        if do in ("fill", "select") and s.get("value") in (None, ""):
            raise ScriptError(f"{where}: {do} needs a value")
        if do == "upload" and not s.get("files"):
            raise ScriptError(f"{where}: upload needs files")
        if do == "goto" and not str(s.get("path", "")).startswith("/"):
            raise ScriptError(f"{where}: goto needs a path starting with /")
        steps.append(Step(say=say, do=do, target=target, value=s.get("value"), path=s.get("path"),
                          files=list(s.get("files") or []), highlight=bool(s.get("highlight")),
                          seconds=float(s.get("seconds", 0))))
    return Clip(id=cid, title=str(data.get("title", cid)), login=data.get("login"), steps=steps)


def load_clip(path: Path) -> Clip:
    return parse_clip(json.loads(Path(path).read_text(encoding="utf-8")))
