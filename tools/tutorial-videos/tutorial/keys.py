"""Finds the AI for Thai key: environment first, then tools/tutorial-videos/.env.local (git-ignored)."""
from __future__ import annotations

from pathlib import Path
from typing import Mapping

NAMES = ("AIFORTHAI_API_KEY", "PATHUMMA_API_KEY")


def load_key(env: Mapping[str, str], file: Path) -> str:
    for n in NAMES:
        if env.get(n):
            return env[n]
    if not file.is_file():
        return ""
    for line in file.read_text(encoding="utf-8").splitlines():
        name, sep, value = line.partition("=")
        if sep and name.strip() in NAMES:
            value = value.strip().strip("'\"")
            # The Thai placeholder from the instructions is not a key.
            if value and value.isascii():
                return value
    return ""
