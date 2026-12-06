"""Turn a local Traffy Fondue dump into redacted, unlabelled narratives for officers to label.

python3 -m training.import_traffy --dump bangkok_traffy.csv --out traffy-unlabelled.jsonl

Use it only after BMA/NECTEC confirm that the dump may be used for training: the endpoint
states no licence, so every row is written with license "unconfirmed", which
training.data_policy does not accept. The tool reads a file you already have (never a URL),
keeps tickets that mention smoke, burning, smell, chemicals or dumped waste, and drops the
address, photos and reporter-facing fields. Narratives are redacted (phone numbers, e-mail,
ID numbers, house numbers, licence plates, links) and marked needs_review, because names and
other details can survive automatic redaction.

Rows have category null, so train_text ignores them until an officer assigns a label.
A closed ticket ("เสร็จสิ้น") is a district action, not an inspection outcome, and is not kept.
"""

import argparse
import csv
import json
import re
import sys
from pathlib import Path

from . import timeparse

KEYWORDS = ("ควัน", "เผา", "กลิ่น", "สารเคมี", "ลักลอบทิ้ง", "กากอุตสาหกรรม", "ถังสารเคมี", "ขยะอันตราย", "รถขนขยะ")
SOURCE = "https://publicapi.traffy.in.th/dump-csv-chadchart/bangkok_traffy.csv"

_REDACTIONS = [
    (re.compile(r"https?://\S+"), "[ลิงก์]"),
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "[อีเมล]"),
    (re.compile(r"(?<!\d)\d{13}(?!\d)"), "[เลขบัตร]"),
    (re.compile(r"(?:\+66|0)\d{1,2}[-\s]?\d{3}[-\s]?\d{3,4}(?!\d)"), "[เบอร์โทร]"),
    (re.compile(r"(?:บ้านเลขที่|เลขที่)\s*\d+(?:/\d+)?"), "[ที่อยู่]"),
    (re.compile(r"(?<!\d)\d{1,4}/\d{1,4}(?!\d)"), "[ที่อยู่]"),
    (re.compile(r"(?<![\w])\d?[ก-ฮ]{1,2}\s?\d{1,4}(?!\d)"), "[ทะเบียนรถ]"),
]


def redact(text):
    for pattern, label in _REDACTIONS:
        text = pattern.sub(label, text)
    return re.sub(r"\s+", " ", text).strip()


def relevant(comment):
    return any(k in comment for k in KEYWORDS)


def cell(coords):
    lng, lat = (float(x) for x in coords.split(","))
    return f"c:{lat:.2f},{lng:.2f}"


def convert(path):
    rows = []
    with open(path, encoding="utf-8-sig", newline="") as fh:
        for r in csv.DictReader(fh):
            comment = (r.get("comment") or "").strip()
            if not comment or not relevant(comment) or not r.get("coords") or not r.get("ticket_id"):
                continue
            try:
                site = cell(r["coords"])
                created = timeparse.parse(r["timestamp"]).isoformat()
            except (ValueError, KeyError):
                continue
            rows.append({"report_code": f"TRAFFY-{r['ticket_id']}", "site": site, "created_at": created,
                         "text": redact(comment), "category": None, "label_version": "1",
                         "needs_review": True, "source": "traffy_fondue", "source_url": SOURCE,
                         "license": "unconfirmed", "origin": "real"})
    return rows


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--dump", required=True, help="a local copy of the Traffy CSV")
    ap.add_argument("--out", required=True)
    a = ap.parse_args(argv)
    if "://" in a.dump:
        print("ใช้ไฟล์ในเครื่องเท่านั้น เครื่องมือนี้ไม่ดาวน์โหลดข้อมูล", file=sys.stderr)
        return 2
    try:
        rows = convert(a.dump)
    except OSError as exc:
        print(f"อ่านไฟล์ไม่ได้: {exc}", file=sys.stderr)
        return 2
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8") as fh:
        for row in rows:
            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
    print(json.dumps({"kept": len(rows), "out": str(out), "license": "unconfirmed"}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
