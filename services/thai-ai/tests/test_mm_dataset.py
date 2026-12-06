import hashlib
import json
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

from training import features, mm_dataset, run

OPENED = "2026-03-02T00:00:00Z"
CREATED = "2026-03-01T00:00:00Z"


def case(**over):
    row = {"report_code": "R1", "case_code": "CS-1", "site": "c:A", "target": 1, "score_at_open": 70,
           "report_created_at": CREATED, "case_opened_at": OPENED, "satellite_signal_times": {},
           "features": features.at([], datetime(2026, 3, 2, tzinfo=timezone.utc))}
    row.update(over)
    return row


class MultimodalDatasetTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "photos").mkdir()
        (self.root / "chips").mkdir()
        self.photo = self.root / "photos" / "R1_1.jpg"
        self.photo.write_bytes(b"not-a-real-jpeg-but-hashable")
        self.report = {"report_code": "R1", "site": "c:A", "created_at": CREATED, "training_consent": True,
                       "photos": [{"n": 1, "sha256": hashlib.sha256(self.photo.read_bytes()).hexdigest()}],
                       "annotation": {"label_version": "1", "visible": ["smoke"], "quality": "usable"}}

    def tearDown(self):
        self.tmp.cleanup()

    def build(self, c, reports=None, texts=None, sats=None):
        return mm_dataset.example(c, "train", mm_dataset.index(reports if reports is not None else [self.report], "report_code", "report"),
                                  mm_dataset.index(texts or [], "report_code", "text"),
                                  mm_dataset.index(sats or [], "source_ref", "satellite"),
                                  self.root / "photos", self.root / "chips")

    def test_signal_vector_follows_signal_keys(self):
        ex = self.build(case())
        self.assertEqual(len(ex["signals"]), len(mm_dataset.SIGNAL_KEYS))
        self.assertEqual(list(mm_dataset.SIGNAL_KEYS), sorted(mm_dataset.SIGNAL_KEYS))

    def test_photo_hash_mismatch_is_rejected(self):
        self.report["photos"][0]["sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            self.build(case())

    def test_photos_and_image_labels_are_used(self):
        ex = self.build(case())
        self.assertEqual(ex["photos"], [self.photo])
        self.assertEqual(ex["inputs"], ["photos"])
        self.assertEqual(ex["aux_image"][mm_dataset.IMAGE_CLASSES.index("smoke")], 1.0)

    def test_text_redacted_after_opening_is_left_out(self):
        text = {"report_code": "R1", "site": "c:A", "label_version": "1", "category": "burning",
                "text": "เห็นควัน", "labelled_at": "2026-03-03T00:00:00Z"}
        ex = self.build(case(), texts=[text])
        self.assertIsNone(ex["text"])
        self.assertIn("text", ex["dropped_late"])
        self.assertNotIn("text", ex["inputs"])

    def test_empty_text_counts_as_absent(self):
        for blank in ("", "   \n"):
            text = {"report_code": "R1", "site": "c:A", "label_version": "1", "category": "burning",
                    "text": blank, "labelled_at": "2026-03-01T05:00:00Z"}
            ex = self.build(case(), texts=[text])
            self.assertIsNone(ex["text"])
            self.assertIsNone(ex["aux_text"])
            self.assertNotIn("text", ex["inputs"])

    def test_text_before_opening_is_used_with_its_category(self):
        text = {"report_code": "R1", "site": "c:A", "label_version": "1", "category": "burning",
                "text": "เห็นควัน", "labelled_at": "2026-03-01T05:00:00Z"}
        ex = self.build(case(), texts=[text])
        self.assertEqual(ex["text"], "เห็นควัน")
        self.assertEqual(ex["aux_text"], mm_dataset.TEXT_CLASSES.index("burning"))

    def test_satellite_needs_a_cached_chip(self):
        sat = {"signal_id": "S1", "source_ref": "ref1", "site": "c:A", "quality": "usable", "label_version": "1",
               "visible": "burn_scar", "observed_at": "2026-02-20T00:00:00Z"}
        c = case(satellite_signal_times={"ref1": "2026-02-21T00:00:00Z"})
        with self.assertRaisesRegex(ValueError, "chip missing"):
            self.build(c, sats=[sat])
        (self.root / "chips" / "S1.npy").write_bytes(b"x")
        ex = self.build(c, sats=[sat])
        self.assertEqual(ex["chip"], self.root / "chips" / "S1.npy")
        self.assertEqual(ex["aux_satellite"], 1)

    def test_only_reviewed_cases_in_the_fusion_split_become_training_examples(self):
        manifest = {"fusion_split": {"train": ["R1", "R2"], "val": [], "test": []}}
        rows = mm_dataset.training_examples([case(), case(report_code="R2", target=None)], manifest,
                                            [self.report], [], [], self.root / "photos", self.root / "chips")
        self.assertEqual([e["report_code"] for e in rows], ["R1"])

    def test_case_row_carries_case_code(self):
        record = {"report_code": "R1", "case_code": "CS-9", "site": "c:A", "outcome": "unknown",
                  "training_target": None, "score_at_open": 40, "created_at": CREATED,
                  "case_opened_at": OPENED, "signals": []}
        self.assertEqual(run.case_row(record)["case_code"], "CS-9")

    def test_tiny_tokens_pad_and_mask(self):
        ids, attn = mm_dataset.tiny_tokens(["ab", ""], length=4)
        self.assertEqual(tuple(ids.shape), (2, 4))
        self.assertEqual(attn[0].tolist(), [1, 1, 0, 0])
        self.assertEqual(attn[1].tolist(), [0, 0, 0, 0])


if __name__ == "__main__":
    unittest.main()
