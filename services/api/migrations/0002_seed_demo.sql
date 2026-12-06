-- DEMO ONLY (applied when SEED_DEMO=true): fictional drop points and demo accounts.
-- Idempotent: databases created before the split already have these rows.
INSERT INTO drop_points (slug, name, address, district, province, location, opening_hours, capacity_kg, current_load_kg, phone) VALUES
('bangkok-chatuchak', 'จุดรับคืนตัวอย่าง จตุจักร', 'ศูนย์ชุมชนตัวอย่าง ถนนพหลโยธิน', 'จตุจักร', 'กรุงเทพมหานคร',
  ST_SetSRID(ST_MakePoint(100.5530, 13.8020), 4326)::geography,
  '[{"day":1,"open":"08:30","close":"17:00"},{"day":2,"open":"08:30","close":"17:00"},{"day":3,"open":"08:30","close":"17:00"},{"day":4,"open":"08:30","close":"17:00"},{"day":5,"open":"08:30","close":"17:00"},{"day":6,"open":"09:00","close":"15:00"}]',
  800, 312, '02-000-0001'),
('bangkok-bangkapi', 'จุดรับคืนตัวอย่าง บางกะปิ', 'สำนักงานเขตตัวอย่าง ถนนลาดพร้าว', 'บางกะปิ', 'กรุงเทพมหานคร',
  ST_SetSRID(ST_MakePoint(100.6450, 13.7650), 4326)::geography,
  '[{"day":1,"open":"08:30","close":"16:30"},{"day":2,"open":"08:30","close":"16:30"},{"day":3,"open":"08:30","close":"16:30"},{"day":4,"open":"08:30","close":"16:30"},{"day":5,"open":"08:30","close":"16:30"}]',
  500, 455, '02-000-0002'),
('bangkok-bangrak', 'จุดรับคืนตัวอย่าง บางรัก', 'ลานกิจกรรมตัวอย่าง ถนนสีลม', 'บางรัก', 'กรุงเทพมหานคร',
  ST_SetSRID(ST_MakePoint(100.5280, 13.7260), 4326)::geography,
  '[{"day":0,"open":"10:00","close":"18:00"},{"day":6,"open":"10:00","close":"18:00"}]',
  300, 40, '02-000-0003'),
('nonthaburi-mueang', 'จุดรับคืนตัวอย่าง เมืองนนทบุรี', 'เทศบาลตัวอย่าง ถนนรัตนาธิเบศร์', 'เมืองนนทบุรี', 'นนทบุรี',
  ST_SetSRID(ST_MakePoint(100.5140, 13.8600), 4326)::geography,
  '[{"day":1,"open":"08:00","close":"16:00"},{"day":2,"open":"08:00","close":"16:00"},{"day":3,"open":"08:00","close":"16:00"},{"day":4,"open":"08:00","close":"16:00"},{"day":5,"open":"08:00","close":"16:00"}]',
  600, 120, '02-000-0004'),
('chiangmai-mueang', 'จุดรับคืนตัวอย่าง เชียงใหม่', 'ศูนย์ชุมชนตัวอย่าง ถนนห้วยแก้ว', 'เมืองเชียงใหม่', 'เชียงใหม่',
  ST_SetSRID(ST_MakePoint(98.9670, 18.7960), 4326)::geography,
  '[{"day":1,"open":"08:30","close":"16:30"},{"day":2,"open":"08:30","close":"16:30"},{"day":3,"open":"08:30","close":"16:30"},{"day":4,"open":"08:30","close":"16:30"},{"day":5,"open":"08:30","close":"16:30"},{"day":6,"open":"09:00","close":"12:00"}]',
  400, 90, '053-000-005'),
('khonkaen-mueang', 'จุดรับคืนตัวอย่าง ขอนแก่น', 'เทศบาลตัวอย่าง ถนนมิตรภาพ', 'เมืองขอนแก่น', 'ขอนแก่น',
  ST_SetSRID(ST_MakePoint(102.8360, 16.4320), 4326)::geography,
  '[{"day":1,"open":"08:30","close":"16:30"},{"day":2,"open":"08:30","close":"16:30"},{"day":3,"open":"08:30","close":"16:30"},{"day":4,"open":"08:30","close":"16:30"},{"day":5,"open":"08:30","close":"16:30"}]',
  400, 380, '043-000-006')
ON CONFLICT DO NOTHING;

-- Accept all categories everywhere except: Bang Rak (weekend popup) takes no large appliances; Khon Kaen takes no lamps.
INSERT INTO drop_point_categories (drop_point_id, category_id)
SELECT d.id, c.id FROM drop_points d CROSS JOIN categories c
WHERE NOT (d.slug = 'bangkok-bangrak' AND c.slug = 'large-appliance')
  AND NOT (d.slug = 'khonkaen-mueang' AND c.slug = 'lamp')
ON CONFLICT DO NOTHING;

-- Demo accounts (dev login by phone): admin, staff at Chatuchak, citizen.
INSERT INTO users (phone, display_name, role, member_code, staff_drop_point_id) VALUES
('0800000001', 'ผู้ดูแลระบบ', 'admin', 'EC-ADMIN1', NULL),
('0800000002', 'เจ้าหน้าที่ จตุจักร', 'staff', 'EC-STAFF1', (SELECT id FROM drop_points WHERE slug='bangkok-chatuchak')),
('0800000003', 'สมชาย ใจดี', 'citizen', 'EC-7K3P9Q', NULL)
ON CONFLICT DO NOTHING;
