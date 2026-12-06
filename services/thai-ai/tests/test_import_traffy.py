import csv
import io
import tempfile
import unittest
from pathlib import Path

from training import import_traffy, train_text

HEADER = ["ticket_id", "type", "organization", "comment", "photo", "photo_after", "coords", "address",
          "subdistrict", "district", "province", "timestamp", "state", "star", "count_reopen", "last_activity"]


def dump(rows):
    tmp = tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8", newline="")
    w = csv.writer(tmp)
    w.writerow(HEADER)
    for r in rows:
        w.writerow([r.get(h, "") for h in HEADER])
    tmp.close()
    return Path(tmp.name)


class RedactTest(unittest.TestCase):
    def test_personal_details_are_removed(self):
        text = ("ควันดำจากบ้านเลขที่ 643/1 ซอยลาดพร้าว 101 โทร 081-234-5678 หรือ +66812345678 "
                "อีเมล somchai@example.com เลขบัตร 1234567890123 รถทะเบียน 1กข 2345 https://line.me/x")
        out = import_traffy.redact(text)
        for leaked in ("643/1", "081-234-5678", "+66812345678", "somchai@example.com", "1234567890123",
                       "1กข 2345", "https://line.me/x"):
            self.assertNotIn(leaked, out)
        self.assertIn("ควันดำ", out)
        self.assertIn("[เบอร์โทร]", out)


class ImportTest(unittest.TestCase):
    def test_only_relevant_tickets_are_kept_and_nothing_is_labelled(self):
        path = dump([
            {"ticket_id": "2026-AAA", "comment": "มีการเผาขยะ ควันดำทุกคืน", "coords": "100.62972,13.78478",
             "timestamp": "2026-09-06 00:48:16.931123+00", "address": "643/1 ลาดพร้าว", "photo": "https://x/p.jpg"},
            {"ticket_id": "2026-BBB", "comment": "ไฟถนนดับ", "coords": "100.5,13.7", "timestamp": "2026-09-06 01:00:00+00"},
        ])
        rows = import_traffy.convert(path)
        self.assertEqual([r["report_code"] for r in rows], ["TRAFFY-2026-AAA"])
        r = rows[0]
        self.assertIsNone(r["category"])
        self.assertEqual(r["license"], "unconfirmed")
        self.assertEqual(r["site"], "c:13.78,100.63")
        self.assertEqual(r["created_at"], "2026-09-06T00:48:16.931123+00:00")
        self.assertNotIn("address", r)
        self.assertNotIn("photo", r)
        self.assertNotIn("643/1", r["text"])
        self.assertTrue(r["needs_review"])

    def test_unlabelled_rows_cannot_reach_the_text_trainer(self):
        path = dump([{"ticket_id": "2026-AAA", "comment": "เผาขยะ", "coords": "100.6,13.7",
                      "timestamp": "2026-09-06 00:48:16+00"}])
        out = Path(tempfile.mkdtemp()) / "traffy.jsonl"
        self.assertEqual(import_traffy.main(["--dump", str(path), "--out", str(out)]), 0)
        records, _ = train_text.load_export(out)
        self.assertEqual(records, [])

    def test_urls_are_refused_so_nothing_is_downloaded(self):
        self.assertEqual(import_traffy.main(["--dump", "https://publicapi.traffy.in.th/x.csv", "--out", "x"]), 2)


if __name__ == "__main__":
    unittest.main()
