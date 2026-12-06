"""Parse the timestamps the Go API and Postgres write, on Python 3.9+.

Go's RFC3339Nano trims trailing zeros, so fractions have 1–9 digits ("…:33.5Z",
"…:33.123456789Z"). Postgres text output can use a space and a short offset
("2026-12-06 01:52:33.931123+00"). Python 3.9's datetime.fromisoformat accepts only
3 or 6 fractional digits and full "+HH:MM" offsets, so normalise first.
"""

import re
from datetime import datetime

_FRACTION = re.compile(r"(\d{2}:\d{2}:\d{2})\.(\d+)")
_SHORT_OFFSET = re.compile(r"([+-]\d{2})$")


def parse(value):
    text = value.strip().replace("Z", "+00:00")
    text = _FRACTION.sub(lambda m: f"{m.group(1)}.{(m.group(2) + '000000')[:6]}", text, count=1)
    text = _SHORT_OFFSET.sub(r"\1:00", text)
    return datetime.fromisoformat(text)
