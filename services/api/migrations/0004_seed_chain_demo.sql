-- DEMO ONLY (applied when SEED_DEMO=true): fictional partners and chain accounts.
INSERT INTO organizations (kind, name, license_no, province, phone)
SELECT v.kind, v.name, v.license_no, v.province, v.phone FROM (VALUES
  ('transporter', 'กรีนโลจิสติกส์ (ตัวอย่าง)', 'ขส.อ.-ตัวอย่าง-001', 'กรุงเทพมหานคร', '020000004'),
  ('recycler',    'โรงงานรีไซเคิลอีเวสต์ไทย (ตัวอย่าง)', 'รง.4-ตัวอย่าง-105', 'ฉะเชิงเทรา', '038000005'),
  ('recycler',    'ศูนย์กำจัดของเสียอันตรายตะวันออก (ตัวอย่าง)', 'รง.4-ตัวอย่าง-101', 'ระยอง', '038000006')
) AS v(kind, name, license_no, province, phone)
WHERE NOT EXISTS (SELECT 1 FROM organizations o WHERE o.name = v.name);

INSERT INTO users (phone, display_name, role, member_code, org_id) VALUES
('0800000004', 'คนขับ กรีนโลจิสติกส์', 'transporter', 'EC-TRANS1',
    (SELECT id FROM organizations WHERE name = 'กรีนโลจิสติกส์ (ตัวอย่าง)')),
('0800000005', 'ฝ่ายรับเข้า โรงงานอีเวสต์ไทย', 'recycler', 'EC-RECYC1',
    (SELECT id FROM organizations WHERE name = 'โรงงานรีไซเคิลอีเวสต์ไทย (ตัวอย่าง)'))
ON CONFLICT DO NOTHING;
