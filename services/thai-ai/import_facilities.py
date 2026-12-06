"""Clean the Department of Industrial Works (DIW) waste-facility register for Over-Loop.

Input:  the DIW open-data CSV "factype101-105-106" (factory types 101 central waste treatment,
        105 sorting/landfill, 106 recycling) and a sub-district centroid CSV (HDX COD-AB Thailand,
        via github.com/prasertcbs/thailand_gis "tambon lat lon location.csv").
Output: gzip JSON {"source_date", "facilities": [...]} that the API loads at start-up.

The DIW register has addresses but no coordinates, so each factory is placed at the centre of
its sub-district (or district / province when the name does not match) and labelled with that
precision. Standard library only.

    python3 import_facilities.py --diw factype101-105-106.csv --tambon "tambon lat lon location.csv" \
        --out ../api/internal/facilities/facilities.json.gz --source-date 2026-12-04
"""

from __future__ import annotations

import argparse
import csv
import gzip
import json
import re
import sys
from collections import defaultdict
from typing import IO, Iterable

TYPE_CODES = {"10100": "101", "10500": "105", "10600": "106"}
HAZ = "อันตราย"
EWASTE_WORDS = ("อิเล็กทรอนิกส์", "อิเล็คทรอนิกส์", "อิเลคทรอนิกส์", "แบตเตอรี่", "แผงวงจร", "เครื่องใช้ไฟฟ้า", "ซากผลิตภัณฑ์")


def _norm(name: str) -> str:
    name = re.sub(r"\s+", "", name or "")
    for prefix in ("จังหวัด", "อำเภอ", "ตำบล", "แขวง", "เขต", "จ.", "อ.", "ต."):
        if name.startswith(prefix) and len(name) > len(prefix):
            name = name[len(prefix):]
    return name


class Centroids:
    def __init__(self) -> None:
        self.tambon: dict[tuple[str, str, str], tuple[float, float]] = {}
        self.amphoe: dict[tuple[str, str], list[tuple[float, float]]] = defaultdict(list)
        self.province: dict[str, list[tuple[float, float]]] = defaultdict(list)


def load_centroids(fh: IO[str]) -> Centroids:
    c = Centroids()
    for r in csv.DictReader(fh):
        p, a, t = _norm(r["ADM1_TH"]), _norm(r["ADM2_TH"]), _norm(r["ADM3_TH"])
        pt = (float(r["lat"]), float(r["lon"]))
        c.tambon[(p, a, t)] = pt
        c.amphoe[(p, a)].append(pt)
        c.province[p].append(pt)
    return c


def build_areas(fh: IO[str]) -> list[dict]:
    """Every sub-district centre, used by the API to find the province of a point (reports, hotspots)."""
    return [{"pcode": r["ADM3_PCODE"], "tambon": r["ADM3_TH"].strip(), "amphoe": r["ADM2_TH"].strip(),
             "province": r["ADM1_TH"].strip(), "lat": round(float(r["lat"]), 6), "lng": round(float(r["lon"]), 6)}
            for r in csv.DictReader(fh)]


def _mean(pts: list[tuple[float, float]]) -> tuple[float, float]:
    return (round(sum(p[0] for p in pts) / len(pts), 6), round(sum(p[1] for p in pts) / len(pts), 6))


def geocode(province: str, district: str, subdistrict: str, c: Centroids):
    """(lat, lng, precision) or None. Precision is subdistrict, district or province."""
    p, a, t = _norm(province), _norm(district), _norm(subdistrict)
    if (p, a, t) in c.tambon:
        return (*c.tambon[(p, a, t)], "subdistrict")
    if (p, a) in c.amphoe:
        return (*_mean(c.amphoe[(p, a)]), "district")
    if p in c.province:
        return (*_mean(c.province[p]), "province")
    return None


def accepts_hazardous(activity: str) -> bool:
    """True when the licensed activity covers hazardous waste.

    Most licences say "ที่ไม่เป็นของเสียอันตราย" (NOT hazardous), so each "อันตราย" is checked for a
    "ไม่" since the previous mention; a mention joined to a negated one by "หรือ" stays negated.
    "ทั้งที่เป็นและไม่เป็น…" (both kinds) counts as hazardous.
    """
    # "วัสดุที่ไม่ใช้แล้ว" (unwanted material) is in almost every licence and is not a negation.
    text = re.sub(r"ไม่ใช่แล้ว", "ใช้แล้ว", activity or "")  # a common typo of ไม่ใช้แล้ว
    text = re.sub(r"ไม่(?:ได้)?ใช้", "ใช้", text)
    if re.search(r"เป็นและไม่เป็น", text):
        return True
    prev_end, prev_negated = 0, False
    for m in re.finditer(HAZ, text):
        gap = text[max(prev_end, m.start() - 40):m.start()]
        negated = "ไม่" in gap or (prev_negated and gap.lstrip().startswith("หรือ"))
        if not negated:
            return True
        prev_end, prev_negated = m.end(), negated
    return False


def handles_ewaste(activity: str) -> bool:
    return any(w in (activity or "") for w in EWASTE_WORDS)


def _int(v: str):
    try:
        return int(float(str(v).replace(",", "").strip()))
    except ValueError:
        return None


def _part(v: str) -> str:
    v = (v or "").strip()
    return "" if v in ("", "-", "NULL", "null") else v


def clean_row(row: dict, c: Centroids):
    reg = _part(row.get("fid", ""))
    type_code = TYPE_CODES.get(_part(row.get("รหัสประเภท", "")))
    if not reg or not type_code or not _part(row.get("ชื่อโรงงาน", "")) or not _part(row.get("จังหวัด", "")):
        return None
    geo = geocode(row.get("จังหวัด", ""), row.get("อำเภอ", ""), row.get("ตำบล", ""), c)
    lat, lng, precision = geo if geo else (None, None, None)
    addr = [_part(row.get("เลขที่", ""))]
    if _part(row.get("หมู่", "")):
        addr.append("หมู่ " + _part(row["หมู่"]))
    if _part(row.get("ซอย", "")):
        addr.append("ซ." + _part(row["ซอย"]))
    if _part(row.get("ถนน", "")):
        addr.append("ถ." + _part(row["ถนน"]))
    activity = _part(row.get("ประกอบกิจการ", ""))
    return {
        "reg_no": reg,
        "old_reg_no": _part(row.get("เลขทะเบียนโรงงานเดิม", "")),
        "type_code": type_code,
        "type_name": _part(row.get("ประเภทโรงงาน", "")),
        "name": _part(row.get("ชื่อโรงงาน", "")),
        "activity": activity,
        "address": " ".join(a for a in addr if a),
        "subdistrict": _part(row.get("ตำบล", "")),
        "district": _part(row.get("อำเภอ", "")),
        "province": _part(row.get("จังหวัด", "")),
        "postcode": _part(row.get("รหัสไปรษณีย์", "")),
        "licensed_year_be": _int(row.get("ปีที่อนุญาต", "")),
        "workers": _int(row.get("คนงานรวม", "")),
        "accepts_hazardous": accepts_hazardous(activity),
        "handles_ewaste": handles_ewaste(activity),
        "lat": lat,
        "lng": lng,
        "location_precision": precision,
    }


def build(rows: Iterable[dict], c: Centroids):
    seen, out = set(), []
    stats = {"rows": 0, "dup": 0, "skipped": 0, "no_location": 0}
    for row in rows:
        stats["rows"] += 1
        f = clean_row(row, c)
        if f is None:
            stats["skipped"] += 1
            continue
        if f["reg_no"] in seen:
            stats["dup"] += 1
            continue
        if f["lat"] is None:
            stats["no_location"] += 1
            continue
        seen.add(f["reg_no"])
        out.append(f)
    return out, stats


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--diw", required=True)
    ap.add_argument("--tambon", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--source-date", required=True, help="วันที่ กรอ. ปรับปรุงข้อมูล (YYYY-MM-DD)")
    ap.add_argument("--areas-out", help="also write sub-district centres (gzip JSON) for the API")
    a = ap.parse_args(argv)
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", a.source_date):
        print("--source-date ต้องเป็น YYYY-MM-DD", file=sys.stderr)
        return 2
    with open(a.tambon, encoding="utf-8-sig") as fh:
        c = load_centroids(fh)
    with open(a.diw, encoding="utf-8-sig", newline="") as fh:
        facilities, st = build(csv.DictReader(fh), c)
    with gzip.open(a.out, "wt", encoding="utf-8") as fh:
        json.dump({"source_date": a.source_date, "facilities": facilities}, fh, ensure_ascii=False, separators=(",", ":"))
    if a.areas_out:
        with open(a.tambon, encoding="utf-8-sig") as fh:
            areas = build_areas(fh)
        with gzip.open(a.areas_out, "wt", encoding="utf-8") as fh:
            json.dump({"source": "HDX COD-AB Thailand (CC BY-IGO)", "areas": areas}, fh, ensure_ascii=False, separators=(",", ":"))
        print(f"ตำบล {len(areas)} แห่ง → {a.areas_out}")
    prec = defaultdict(int)
    for f in facilities:
        prec[f["location_precision"]] += 1
    print(f"อ่าน {st['rows']} แถว · บันทึก {len(facilities)} · ซ้ำ {st['dup']} · ข้าม {st['skipped']} · ไม่มีพิกัด {st['no_location']}")
    print("ความละเอียดพิกัด: " + ", ".join(f"{k} {v}" for k, v in sorted(prec.items())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
