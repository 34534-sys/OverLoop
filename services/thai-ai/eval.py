"""Measure how well the vision pipeline observes parts, against hand-labelled devices.

Layout::

    dataset/
      phone1/
        screen.jpg  back.jpg  ...      # file stem = shot id
        labels.json                    # {"category": "phone-tablet", "route": "repair",
                                       #  "parts": {"screen": "damaged", "battery": "ok"}}

Usage (stdlib only, Python 3.11+)::

    VISION_TOKEN=... python3.11 eval.py dataset \
        --target gemini=http://127.0.0.1:8090/assess \
        --target pathumma=http://127.0.0.1:8092/assess [--categories cats.json]

The vision service picks its provider at start-up (``VISION_PROVIDER``), so run
one instance per provider and give each a ``--target name=url``. Every device
is sent once per target. Reports per-part accuracy, Cohen's kappa over part
states, route agreement, latency p50/p95 and ``providers_seen`` (the
``provider`` each response reported, which shows a silent fallback). With two
or more targets, ``comparison`` gives each target's delta against the first.
A device whose request fails counts as an error and is left out of the
accuracy figures (so compare ``errors`` too).
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time
import urllib.request
import uuid
from collections import Counter, defaultdict
from dataclasses import dataclass

IMAGE_EXT = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png"}
DEFAULT_CATEGORIES = [{"slug": "phone-tablet", "name_th": "มือถือ/แท็บเล็ต"}]


@dataclass
class Device:
    name: str
    category: str
    route: str
    parts: dict
    shots: list  # [(shot id, path)]


def load_devices(root: str) -> list[Device]:
    devices = []
    for name in sorted(os.listdir(root)):
        folder = os.path.join(root, name)
        labels_path = os.path.join(folder, "labels.json")
        if not os.path.isfile(labels_path):
            continue
        with open(labels_path, encoding="utf-8") as fh:
            labels = json.load(fh)
        shots = sorted((os.path.splitext(f)[0], os.path.join(folder, f)) for f in os.listdir(folder)
                       if os.path.splitext(f)[1].lower() in IMAGE_EXT)
        devices.append(Device(name, labels.get("category", ""), labels.get("route", ""),
                              dict(labels.get("parts", {})), shots))
    return devices


def cohen_kappa(a: list[str], b: list[str]) -> float:
    n = len(a)
    if n == 0:
        return 0.0
    observed = sum(x == y for x, y in zip(a, b)) / n
    ca, cb = Counter(a), Counter(b)
    expected = sum(ca[k] * cb[k] for k in set(ca) | set(cb)) / (n * n)
    if expected == 1.0:
        return 1.0 if observed == 1.0 else 0.0
    return (observed - expected) / (1 - expected)


def percentile(values: list[float], p: float) -> float:
    """Nearest-rank percentile."""
    if not values:
        return 0
    ordered = sorted(values)
    return ordered[max(0, math.ceil(p / 100 * len(ordered)) - 1)]


def evaluate(devices: list[Device], assess, clock=time.monotonic) -> dict:
    per_part = defaultdict(lambda: [0, 0])  # part → [correct, total]
    truth, predicted, latencies = [], [], []
    routes_ok = routes_total = errors = 0
    providers = Counter()
    for device in devices:
        start = clock()
        try:
            result = assess(device)
        except Exception as exc:  # noqa: BLE001 - report and carry on
            errors += 1
            print(f"  ! {device.name}: {exc}", file=sys.stderr)
            continue
        latencies.append((clock() - start) * 1000)
        providers[str(result.get("provider") or "unknown")] += 1
        states = {o.get("part"): o.get("state", "unseen") for o in result.get("observations", [])}
        for part, want in device.parts.items():
            got = states.get(part, "unseen")
            per_part[part][0] += got == want
            per_part[part][1] += 1
            truth.append(want)
            predicted.append(got)
        if device.route:
            routes_total += 1
            routes_ok += result.get("route") == device.route
    correct = sum(c for c, _ in per_part.values())
    total = sum(t for _, t in per_part.values())
    return {
        "devices": len(devices),
        "errors": errors,
        "per_part": {p: {"accuracy": round(c / t, 3), "n": t} for p, (c, t) in sorted(per_part.items())},
        "overall_accuracy": round(correct / total, 3) if total else 0.0,
        "kappa": round(cohen_kappa(truth, predicted), 3),
        "route_agreement": round(routes_ok / routes_total, 3) if routes_total else 0.0,
        "latency_ms": {"p50": round(percentile(latencies, 50)), "p95": round(percentile(latencies, 95))},
        "providers_seen": dict(sorted(providers.items())),
    }


ACCURACY_MARGIN = 0.05  # plan: Pathumma becomes primary when accuracy is no more than 0.05 below Gemini


def compare(reports: dict) -> dict:
    """Each target's change against the first one (the baseline)."""
    names = list(reports)
    if not names:
        return {"baseline": None, "vs_baseline": {}}
    base = reports[names[0]]
    out = {}
    for name in names[1:]:
        r = reports[name]
        acc = round(r["overall_accuracy"] - base["overall_accuracy"], 3)
        out[name] = {
            "overall_accuracy": acc,
            "kappa": round(r["kappa"] - base["kappa"], 3),
            "route_agreement": round(r["route_agreement"] - base["route_agreement"], 3),
            "errors": r["errors"] - base["errors"],
            "latency_p50_ms": r["latency_ms"]["p50"] - base["latency_ms"]["p50"],
            "latency_p95_ms": r["latency_ms"]["p95"] - base["latency_ms"]["p95"],
            "within_0_05_accuracy": acc >= -ACCURACY_MARGIN,
        }
    return {"baseline": names[0], "vs_baseline": out}


def parse_target(spec: str) -> tuple[str, str]:
    """``name=url`` or a bare url (named after itself)."""
    name, sep, url = spec.partition("=")
    if not sep:
        name, url = spec, spec
    name, url = name.strip(), url.strip()
    if not name or not url.startswith(("http://", "https://")):
        raise ValueError(f"target must be name=http(s)://host/assess, got {spec!r}")
    return name, url


def _multipart(fields: list[tuple[str, str, bytes, str | None]]) -> tuple[str, bytes]:
    boundary = uuid.uuid4().hex
    out = bytearray()
    for name, filename, data, ctype in fields:
        out += f"--{boundary}\r\n".encode()
        disp = f'form-data; name="{name}"' + (f'; filename="{filename}"' if filename else "")
        out += f"Content-Disposition: {disp}\r\n".encode()
        if ctype:
            out += f"Content-Type: {ctype}\r\n".encode()
        out += b"\r\n" + data + b"\r\n"
    out += f"--{boundary}--\r\n".encode()
    return f"multipart/form-data; boundary={boundary}", bytes(out)


def http_assess(url: str, token: str, categories: list[dict], timeout: float = 90):
    def assess(device: Device) -> dict:
        fields = []
        for shot, path in device.shots:
            with open(path, "rb") as fh:
                data = fh.read()
            fields.append(("image", os.path.basename(path), data, IMAGE_EXT[os.path.splitext(path)[1].lower()]))
            fields.append(("shot", "", shot.encode(), None))
        if device.category:
            fields.append(("category", "", device.category.encode(), None))
        fields.append(("categories", "", json.dumps(categories, ensure_ascii=False).encode(), None))
        ctype, body = _multipart(fields)
        req = urllib.request.Request(url, data=body, method="POST",
                                     headers={"Content-Type": ctype, "X-Vision-Token": token})
        with urllib.request.urlopen(req, timeout=timeout) as resp:  # noqa: S310 - URL given by the operator
            return json.loads(resp.read())
    return assess


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("dataset")
    ap.add_argument("--target", action="append", required=True, metavar="NAME=URL",
                    help="an /assess URL to evaluate; repeat to compare providers (first = baseline)")
    ap.add_argument("--categories", help="JSON file of [{slug, name_th}] (default: phone-tablet only)")
    args = ap.parse_args(argv)
    categories = DEFAULT_CATEGORIES
    if args.categories:
        with open(args.categories, encoding="utf-8") as fh:
            categories = json.load(fh)
    try:
        targets = dict(parse_target(t) for t in args.target)
    except ValueError as exc:
        ap.error(str(exc))
    devices = load_devices(args.dataset)
    if not devices:
        print("no <device>/labels.json folders found", file=sys.stderr)
        return 1
    token = os.environ.get("VISION_TOKEN", "")
    reports = {}
    for name, url in targets.items():
        print(f"evaluating {name} ({len(devices)} devices)…", file=sys.stderr)
        reports[name] = evaluate(devices, http_assess(url, token, categories))
    print(json.dumps({"targets": reports, "comparison": compare(reports)}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
