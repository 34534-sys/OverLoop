-- Fictional demo data (SEED_DEMO only): the demo hazardous-waste plant gets a licensed register
-- entry so the demo chain can still move hazardous lots after the licence check.
INSERT INTO facilities (reg_no, type_code, type_name, name, activity, province, district, accepts_hazardous,
    location, location_precision, source, source_date)
VALUES ('DEMO-101-0001', '101', 'โรงงานปรับคุณภาพของเสียรวม', 'ศูนย์กำจัดของเสียอันตรายตะวันออก (ตัวอย่าง)',
    'บำบัดและกำจัดของเสียอันตราย (ข้อมูลตัวอย่าง)', 'ระยอง', 'เมืองระยอง', true,
    ST_SetSRID(ST_MakePoint(101.28, 12.68), 4326)::geography, 'district', 'demo', '2026-12-04')
ON CONFLICT (reg_no) DO NOTHING;

UPDATE organizations SET facility_id = (SELECT id FROM facilities WHERE reg_no = 'DEMO-101-0001')
WHERE kind = 'recycler' AND name = 'ศูนย์กำจัดของเสียอันตรายตะวันออก (ตัวอย่าง)';
