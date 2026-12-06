import csv
import gzip
import io
import json
import os
import tempfile
import unittest
from contextlib import redirect_stdout

import import_facilities as imp

TAMBON_HEADER = "ADM3_EN,ADM3_TH,ADM3_PCODE,ADM2_EN,ADM2_TH,ADM2_PCODE,ADM1_EN,ADM1_TH,ADM1_PCODE,ADM0_EN,ADM0_TH,ADM0_PCODE,lat,lon\n"
TAMBON_ROWS = [
    "Bang Kadi,บางกะดี,TH130101,Mueang Pathum Thani,เมืองปทุมธานี,TH1301,Pathum Thani,ปทุมธานี,TH13,Thailand,ประเทศไทย,TH,14.0,100.5\n",
    "Bang Prok,บางปรอก,TH130102,Mueang Pathum Thani,เมืองปทุมธานี,TH1301,Pathum Thani,ปทุมธานี,TH13,Thailand,ประเทศไทย,TH,14.2,100.7\n",
    "Khlong Nueng,คลองหนึ่ง,TH130201,Khlong Luang,คลองหลวง,TH1302,Pathum Thani,ปทุมธานี,TH13,Thailand,ประเทศไทย,TH,14.1,100.6\n",
]
DIW_HEADER = ["เลขทะเบียนโรงงานเดิม", "fid", "รหัสประเภท", "ประเภทโรงงาน", "จำพวก", "ปีที่อนุญาต", "ชื่อโรงงาน",
              "ประกอบกิจการ", "เลขที่", "หมู่", "ซอย", "ถนน", "ตำบล", "อำเภอ", "จังหวัด", "รหัสไปรษณีย์",
              "เงินทุนรวม (ล้านบาท)", "คนงานรวม", "แรงม้า"]


def diw_row(**over):
    row = dict(zip(DIW_HEADER, ["3-105-1/60ปท", "10130100125601", "10500", "โรงงานคัดแยก", "3", "2560",
                                "บริษัท ตัวอย่าง จำกัด", "คัดแยกวัสดุที่ไม่ใช้แล้วที่เป็นของเสียอันตราย", "9", "  2",
                                "NULL", "ติวานนท์", "บางกะดี", "เมืองปทุมธานี", "ปทุมธานี", "12000", "46", "21", "461.67"]))
    row.update(over)
    return row


def centroids():
    return imp.load_centroids(io.StringIO(TAMBON_HEADER + "".join(TAMBON_ROWS)))


class Hazardous(unittest.TestCase):
    def test_plain_hazardous_activity(self):
        self.assertTrue(imp.accepts_hazardous("คัดแยกวัสดุที่ไม่ใช้แล้วที่เป็นของเสียอันตราย"))

    def test_negated_phrasings_are_not_hazardous(self):
        for text in [
            "คัดแยกวัสดุที่ไม่ใช้แล้วที่ไม่เป็นของเสียอันตราย",
            "คัดแยกวัสดุที่ไม่ใช้แล้ว ที่ไม่เป็นอันตราย",
            "คัดแยกวัสดุที่ไม่ใช้แล้วที่ไม่ใช่ของเสียอันตราย",
            "คัดแยกวัสดุที่ไม่ใช้แล้วที่ไม่อันตราย",
            "โรงงานบำบัดน้ำเสียรวม ที่ไม่มีองค์ประกอบหรือปนเปื้อนสารอันตราย หรือมีคุณสมบัติที่เป็นสารอันตราย",
            "ผลิตน้ำมันไบโอดีเซลจากน้ำมันพืชใช้แล้ว",
        ]:
            with self.subTest(text=text):
                self.assertFalse(imp.accepts_hazardous(text))

    def test_both_kinds_counts_as_hazardous(self):
        self.assertTrue(imp.accepts_hazardous("คัดแยกวัสดุทั้งที่เป็นและไม่เป็นของเสียอันตราย"))
        self.assertTrue(imp.accepts_hazardous("คัดแยกขยะที่ไม่เป็นของเสียอันตราย และกากที่เป็นของเสียอันตราย"))

    def test_ewaste_keywords(self):
        self.assertTrue(imp.handles_ewaste("รื้อแยกชิ้นส่วนอิเล็กทรอนิกส์"))
        self.assertTrue(imp.handles_ewaste("คัดแยกแบตเตอรี่ใช้แล้ว"))
        self.assertFalse(imp.handles_ewaste("คัดแยกกระดาษ"))


class Geocode(unittest.TestCase):
    def test_exact_subdistrict(self):
        self.assertEqual(imp.geocode("ปทุมธานี", "เมืองปทุมธานี", "บางกะดี", centroids()), (14.0, 100.5, "subdistrict"))

    def test_falls_back_to_district_then_province_average(self):
        lat, lng, prec = imp.geocode("ปทุมธานี", "เมืองปทุมธานี", "ไม่มีตำบลนี้", centroids())
        self.assertEqual(prec, "district")
        self.assertAlmostEqual(lat, 14.1)
        self.assertAlmostEqual(lng, 100.6)
        lat, lng, prec = imp.geocode("ปทุมธานี", "ไม่มีอำเภอนี้", "x", centroids())
        self.assertEqual(prec, "province")
        self.assertAlmostEqual(lat, 14.1)

    def test_spaces_and_prefixes_are_ignored(self):
        self.assertEqual(imp.geocode(" จ.ปทุมธานี", "อ.เมืองปทุมธานี ", "ต.บางกะดี", centroids())[2], "subdistrict")

    def test_unknown_province(self):
        self.assertIsNone(imp.geocode("ไม่มีจังหวัด", "x", "y", centroids()))


class CleanRow(unittest.TestCase):
    def test_fields(self):
        f = imp.clean_row(diw_row(), centroids())
        self.assertEqual(f["reg_no"], "10130100125601")
        self.assertEqual(f["old_reg_no"], "3-105-1/60ปท")
        self.assertEqual(f["type_code"], "105")
        self.assertEqual(f["name"], "บริษัท ตัวอย่าง จำกัด")
        self.assertEqual(f["province"], "ปทุมธานี")
        self.assertEqual(f["address"], "9 หมู่ 2 ถ.ติวานนท์")
        self.assertEqual(f["licensed_year_be"], 2560)
        self.assertEqual(f["workers"], 21)
        self.assertTrue(f["accepts_hazardous"])
        self.assertEqual((f["lat"], f["lng"], f["location_precision"]), (14.0, 100.5, "subdistrict"))

    def test_rejects_rows_without_registration_or_type(self):
        self.assertIsNone(imp.clean_row(diw_row(fid=""), centroids()))
        self.assertIsNone(imp.clean_row(diw_row(**{"รหัสประเภท": "99999"}), centroids()))
        self.assertIsNone(imp.clean_row(diw_row(**{"ชื่อโรงงาน": "NULL"}), centroids()))

    def test_bad_numbers_become_none(self):
        f = imp.clean_row(diw_row(**{"คนงานรวม": "NULL", "ปีที่อนุญาต": "-"}), centroids())
        self.assertIsNone(f["workers"])
        self.assertIsNone(f["licensed_year_be"])


class Areas(unittest.TestCase):
    def test_areas_list_every_subdistrict(self):
        areas = imp.build_areas(io.StringIO(TAMBON_HEADER + "".join(TAMBON_ROWS)))
        self.assertEqual(len(areas), 3)
        self.assertEqual(areas[0], {"pcode": "TH130101", "tambon": "บางกะดี", "amphoe": "เมืองปทุมธานี",
                                    "province": "ปทุมธานี", "lat": 14.0, "lng": 100.5})


class Main(unittest.TestCase):
    def test_writes_gzip_json_deduplicated_with_report(self):
        with tempfile.TemporaryDirectory() as d:
            diw, tam, out = (os.path.join(d, n) for n in ("diw.csv", "tambon.csv", "out.json.gz"))
            with open(diw, "w", encoding="utf-8-sig", newline="") as fh:
                w = csv.DictWriter(fh, DIW_HEADER)
                w.writeheader()
                w.writerow(diw_row())
                w.writerow(diw_row())  # duplicate registration
                w.writerow(diw_row(fid="10130100125602", **{"จังหวัด": "ไม่มีจังหวัด"}))
            with open(tam, "w", encoding="utf-8") as fh:
                fh.write(TAMBON_HEADER + "".join(TAMBON_ROWS))
            buf = io.StringIO()
            with redirect_stdout(buf):
                self.assertEqual(imp.main(["--diw", diw, "--tambon", tam, "--out", out, "--source-date", "2026-12-04",
                                           "--areas-out", out + ".areas"]), 0)
            with gzip.open(out + ".areas", "rt", encoding="utf-8") as fh:
                self.assertEqual(len(json.load(fh)["areas"]), 3)
            with gzip.open(out, "rt", encoding="utf-8") as fh:
                data = json.load(fh)
            self.assertEqual(data["source_date"], "2026-12-04")
            self.assertEqual([f["reg_no"] for f in data["facilities"]], ["10130100125601"])
            self.assertIn("ไม่มีพิกัด 1", buf.getvalue())
            self.assertIn("ซ้ำ 1", buf.getvalue())


if __name__ == "__main__":
    unittest.main()
