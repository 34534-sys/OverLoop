"""Join cross-fitted component predictions to reviewed cases without label leakage.

Prediction JSONL rows must be produced by models that did not train on the
case's site. Scores are predictions, never officer annotations or true labels.
"""

import json
import math
from collections import Counter

from . import timeparse

SCORES = {
    "image": ("smoke", "fire", "waste_pile", "chemical_drums", "ewaste", "truck", "ground_change"),
    "text": ("burning", "dumping", "truck", "smell", "unrelated"),
    "satellite": ("visible_change",),
}


def feature_names():
    return {mod: tuple(f"{mod}_{name}_p" for name in names) for mod, names in SCORES.items()}


def load(path):
    with open(path, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def moment(value):
    if not isinstance(value, str):
        raise ValueError("evidence time is missing")
    try:
        parsed = timeparse.parse(value)
    except ValueError as exc:
        raise ValueError("evidence time is invalid") from exc
    if parsed.tzinfo is None:
        raise ValueError("evidence time requires a timezone")
    return parsed


def augment(rows, manifest, predictions, text_rows):
    splits = {code: part for part in ("train", "val", "test")
              for code in manifest["fusion_split"][part]}
    train_sites = {r["site"] for r in rows if splits.get(r["report_code"]) == "train"}
    by_code = {r["report_code"]: r for r in rows if r["report_code"] in splits}
    text_by_code = {r["report_code"]: r for r in text_rows}
    if len(text_by_code) != len(text_rows):
        raise ValueError("duplicate text export report_code")
    observed = set()
    coverage = {part: {mod: Counter() for mod in SCORES} for part in ("train", "val", "test")}
    names = feature_names()
    for row in rows:
        row["features"] = dict(row["features"])
        for mod in SCORES:
            row["features"][f"{mod}_available"] = 0
            row["features"].update({name: 0.0 for name in names[mod]})
    for p in predictions:
        mod = p.get("modality")
        code = p.get("report_code")
        if mod not in SCORES or code not in by_code:
            raise ValueError("prediction has unknown modality or report_code")
        row = by_code[code]
        part = splits[code]
        if p.get("site") != row["site"]:
            raise ValueError("prediction site differs from case site")
        if p.get("prediction_type") != ("out_of_fold" if part == "train" else "held_out"):
            raise ValueError("prediction lacks required out-of-fold/held-out provenance")
        trained_sites = p.get("training_sites")
        if not isinstance(trained_sites, list) or not trained_sites or not all(isinstance(s, str) for s in trained_sites):
            raise ValueError("prediction requires training_sites provenance")
        if row["site"] in trained_sites or not set(trained_sites) <= train_sites:
            raise ValueError("prediction model trained on evaluation site or outside train split")
        if not isinstance(p.get("model_sha256"), str) or len(p["model_sha256"]) != 64 or any(c not in "0123456789abcdef" for c in p["model_sha256"]):
            raise ValueError("prediction requires model SHA-256")
        input_time = moment(p.get("input_time"))
        cutoff = moment(row["case_opened_at"])
        if input_time > cutoff:
            raise ValueError("prediction input is later than case opening")
        if mod == "image":
            source_time = moment(row["report_created_at"])
        elif mod == "text":
            text = text_by_code.get(code)
            if not text or text.get("site") != row["site"] or text.get("label_version") != "1":
                raise ValueError("text prediction lacks a matching reviewed redaction")
            source_time = moment(text.get("labelled_at"))
        else:
            source = row.get("satellite_signal_times", {}).get(p.get("source_ref"))
            if not source:
                raise ValueError("satellite prediction is not linked to a pre-case signal")
            source_time = moment(source)
        if input_time < source_time:
            raise ValueError("prediction predates its source evidence")
        key = (code, mod, p.get("source_ref") if mod == "satellite" else None)
        if key in observed:
            raise ValueError("duplicate modality prediction")
        observed.add(key)
        scores = p.get("scores")
        if not isinstance(scores, dict) or set(scores) != set(SCORES[mod]):
            raise ValueError("prediction scores have wrong classes")
        for cls, name in zip(SCORES[mod], names[mod]):
            score = scores[cls]
            if isinstance(score, bool) or not isinstance(score, (int, float)) or not math.isfinite(score) or not 0 <= score <= 1:
                raise ValueError("prediction score must be a probability")
            row["features"][name] = max(row["features"][name], float(score))
        row["features"][f"{mod}_available"] = 1
        coverage[part][mod][row["target"]] += 1
    missing = [(part, mod) for part in coverage for mod in SCORES
               if coverage[part][mod][0] == 0 or coverage[part][mod][1] == 0]
    if missing:
        raise ValueError(f"each modality needs reviewed positive and negative cases in every split: {missing}")
    return {part: {mod: dict(counts) for mod, counts in mods.items()} for part, mods in coverage.items()}
