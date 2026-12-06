-- DEMO ONLY (applied when SEED_DEMO=true): a community repair shop and its account.
INSERT INTO organizations (kind, name, license_no, province, phone)
SELECT 'repairer', 'Repair Café ชุมชนจตุจักร (ตัวอย่าง)', '', 'กรุงเทพมหานคร', '020000006'
WHERE NOT EXISTS (SELECT 1 FROM organizations WHERE name = 'Repair Café ชุมชนจตุจักร (ตัวอย่าง)');

INSERT INTO users (phone, display_name, role, member_code, org_id) VALUES
('0800000006', 'ช่างซ่อม Repair Café', 'repairer', 'EC-REPAIR',
    (SELECT id FROM organizations WHERE name = 'Repair Café ชุมชนจตุจักร (ตัวอย่าง)'))
ON CONFLICT DO NOTHING;
