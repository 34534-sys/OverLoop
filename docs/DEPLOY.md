# Deploy Over-Loop: Supabase + Render

ขั้นตอนใช้เวลาประมาณ 20–30 นาที ทำครั้งเดียว ต้องมีบัญชี Supabase และ Render (สมัครฟรีด้วย GitHub ได้)

```
ผู้ใช้ ──▶ e-loop (Render, 1 container)
              ├─ Next.js เว็บ  ── /api/v1/* ──▶ Go API ──▶ Supabase Postgres + PostGIS
              │                                   └──▶ Rust AI ──▶ Gemini
              └─ ล็อกอินอีเมล OTP ──▶ Supabase Auth
```

## 1. Supabase (ฐานข้อมูล + ล็อกอิน)

1. https://supabase.com/dashboard → **New project**
   - Region: **Southeast Asia (Singapore)** ให้ตรงกับ Render
   - ตั้ง Database password ที่ยาวและเดายาก แล้วเก็บไว้ (ใช้ในข้อ 3)
2. **ไม่ต้องสร้างตาราง** — API จะสร้างตาราง เปิด PostGIS และล็อกสิทธิ์ให้เองตอนเริ่มครั้งแรก
3. ปุ่ม **Connect** (บนสุด) → แท็บ **Session pooler** → คัดลอก URI
   รูปแบบ: `postgresql://postgres.<ref>:<password>@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`
   - เติม `?sslmode=require` ต่อท้าย → นี่คือ `DATABASE_URL`
   - ใช้ **Session pooler** เท่านั้น (Direct connection เป็น IPv6 ซึ่ง Render ต่อไม่ได้, Transaction pooler ไม่รองรับ prepared statements)
4. **Project Settings → API**: คัดลอก
   - Project URL `https://<ref>.supabase.co` → `SUPABASE_URL` และ `NEXT_PUBLIC_SUPABASE_URL`
   - `anon` / publishable key → `NEXT_PUBLIC_SUPABASE_ANON_KEY` (คีย์นี้เปิดเผยได้ ฝังในหน้าเว็บอยู่แล้ว)
   - **ห้าม** ใช้ `service_role` / secret key ที่ไหนในระบบนี้
5. **Authentication → Sign In / Providers → Email**: ตรวจว่าเปิดใช้งานอยู่ (ค่าเริ่มต้น) — การกรอกรหัส OTP ถือเป็นการยืนยันอีเมลแล้ว
6. **Authentication → Emails → Magic Link** แก้เทมเพลตให้มีรหัส 6 หลัก เช่น
   ```html
   <h2>รหัสเข้าสู่ระบบ Over-Loop</h2>
   <p>รหัสของคุณคือ <b style="font-size:24px">{{ .Token }}</b> (ใช้ได้ 1 ชั่วโมง)</p>
   <p>หรือกดลิงก์: <a href="{{ .ConfirmationURL }}">เข้าสู่ระบบ</a></p>
   ```
7. **Authentication → URL Configuration**
   - Site URL: `https://e-loop.onrender.com` (หรือโดเมนของคุณ)
   - Redirect URLs: เพิ่ม `https://e-loop.onrender.com/login`
8. (แนะนำก่อนใช้งานจริง) **Authentication → Emails → SMTP Settings** ต่อบริการส่งอีเมล เช่น Resend / SendGrid
   — อีเมลในตัวของ Supabase ส่งได้แค่ไม่กี่ฉบับต่อชั่วโมง เหมาะกับการทดสอบเท่านั้น
9. (แนะนำ) **เข้าสู่ระบบด้วย LINE** สำหรับคนที่ไม่ใช้อีเมล
   1. https://developers.line.biz/console → สร้าง Provider → สร้าง channel แบบ **LINE Login**
      - Callback URL: `https://<ref>.supabase.co/auth/v1/callback`
      - จด **Channel ID** และ **Channel secret**
   2. Supabase → **Authentication → Sign In / Providers → Custom provider (OIDC)** → เพิ่มใหม่
      - Identifier: `line` (ชื่อในระบบจะเป็น `custom:line`)
      - Issuer: `https://access.line.me`
      - Client ID = Channel ID, Client secret = Channel secret, Scopes: `openid profile`
   3. Render → Environment ใส่ `NEXT_PUBLIC_LINE_LOGIN=1` แล้วกด Manual Deploy (ถ้าตั้ง Identifier เป็นชื่ออื่น ให้ใส่ `LINE_PROVIDER_ID=custom:<ชื่อนั้น>` ด้วย)
   4. กลับไปที่ LINE channel แล้วกด **Publish** (ถ้ายังเป็น Developing จะเข้าได้เฉพาะผู้ดูแลและผู้ทดสอบของ channel)

   บัญชีที่เข้าด้วย LINE เป็นบัตรสมาชิกใบใหม่ ใช้แค่ชื่อในไลน์ ไม่ผูกกับบัญชีอีเมลเดิม และไม่ได้สิทธิ์ผู้ดูแลจาก `ADMIN_EMAILS`

## 2. Render (บริการเดียว: เว็บ + API + AI ใน container เดียว)

ใช้ช่องบริการบน Render แค่ **1 ช่อง** (`Dockerfile` ที่ root ของ repo รันเว็บ Next.js บนพอร์ตของ Render
และรัน Go API กับ Rust AI อยู่ข้างใน — เบราว์เซอร์คุยกับเว็บอย่างเดียว เว็บส่งต่อ `/api/v1/*` ให้ API เอง)

1. ต้องมีช่องว่างใน workspace อย่างน้อย 1 ช่อง (แพ็กเกจฟรีจำกัด 25 บริการต่อ workspace)
2. https://dashboard.render.com → **New → Blueprint** → เลือก repo `Over-Loop` → Render อ่าน `render.yaml` แล้วสร้างบริการ `e-loop`
3. กรอกค่าที่ Render ถาม:

| ตัวแปร | ค่า |
|---|---|
| `DATABASE_URL` | URI จาก Supabase ข้อ 1.3 (+ `?sslmode=require`) |
| `SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon / publishable key |
| `ADMIN_EMAILS` | อีเมลของคุณ (คั่นด้วย `,`) — ล็อกอินครั้งแรกได้สิทธิ์ผู้ดูแล |
| `NEXT_PUBLIC_SITE_URL`, `CORS_ORIGINS` | URL ของบริการ เช่น `https://e-loop.onrender.com` |
| `PATHUMMA_API_KEY` | คีย์จาก AI for Thai (aiforthai.in.th) ใช้ทั้งตรวจภาพและแชตบอต |
| `GEMINI_API_KEY` | คีย์จาก Google AI Studio ใช้สำรองเมื่อ Pathumma ล่ม (ถ้าไม่มีคีย์ใดเลย ตรวจภาพจะแจ้ง AI ไม่พร้อม แชตบอตตอบจากคู่มือ) |
| `FIRMS_MAP_KEY` | คีย์ฟรีจาก NASA FIRMS (firms.modaps.eosdis.nasa.gov/api/map_key) ดึงจุดความร้อนจากดาวเทียมทุก 3 ชั่วโมง ถ้าไม่ใส่ เรดาร์ยังรับแจ้งเหตุและสัญญาณห่วงโซ่ได้ แต่ไม่มีจุดความร้อน |
| `SENTINEL_AUTO` | `true` ให้ API ตรวจภาพ Sentinel-2 ก่อน–หลังสำหรับจุดสัญญาณล่าสุดไม่เกิน 3 จุดทุก 24 ชั่วโมง ผ่าน Earth Search; หากภาพเมฆบังหรืออ่านไม่ได้จะข้ามโดยไม่สร้างสัญญาณ (ค่าเริ่มต้น `false` นอก Render Blueprint) |
| `MODEL_SCORES_TOKEN` | รหัสลับที่เครื่องให้คะแนนโมเดล multimodal ใช้ส่งคะแนนทดลองเข้า `POST /api/v1/internal/model-scores` ถ้าไม่ใส่ endpoint นี้ปิดอยู่ คะแนนแสดงให้เจ้าหน้าที่ในหน้าเคสเท่านั้นและไม่ใช้จัดคิว ตั้งค่าเองใน Render และเครื่องให้คะแนน ห้ามใส่ใน repository หรือแชต |

Blueprint ตั้ง `VISION_PROVIDER=pathumma` ไว้แล้ว: ระบบถาม Pathumma ก่อน ถ้า Pathumma ล่มหรือยังไม่มีคีย์จะใช้ Gemini แทน และไม่สร้างผลจำลองเด็ดขาด แชตบอตก็ใช้ลำดับเดียวกัน API ของ Pathumma รับภาพครั้งละหนึ่งรูป ระบบจึงส่งรูปแต่ละมุมพร้อมกันและรวมผลด้วยเกณฑ์ตรวจสภาพของ Over-Loop ห้ามใส่คีย์ใน repository หรือแชต และควรวัดความแม่นกับภาพจริงที่เจ้าหน้าที่ตรวจยืนยันแล้ว (`services/thai-ai/eval.py`) ก่อนเปิดให้ผู้ใช้ทั่วไป ถ้าต้องการใช้ Gemini อย่างเดียว ตั้ง `VISION_PROVIDER=gemini`

   ถ้า Render ตั้ง URL ต่างจากที่กรอก (เช่นมีตัวเลขต่อท้าย) ให้แก้ `NEXT_PUBLIC_SITE_URL` / `CORS_ORIGINS` เป็น URL จริง
   แล้วกด **Manual Deploy** (ค่า `NEXT_PUBLIC_*` ถูกฝังตอน build)
4. build ครั้งแรกใช้เวลา ~10–15 นาที (คอมไพล์ Go + Rust + Next.js) แล้วเปิด `https://<บริการ>.onrender.com/healthz` ต้องได้ `{"status":"ok"}`

> แยกเป็น 3 บริการภายหลังได้ (มี `services/api/Dockerfile` และ `services/vision/Dockerfile` อยู่แล้ว) เมื่อมีผู้ใช้มากขึ้นจนต้องขยายแยกกัน

## 3. เริ่มใช้งาน

1. เปิดเว็บ → **เข้าสู่ระบบ** ด้วยอีเมลที่อยู่ใน `ADMIN_EMAILS` → ระบบพาไปหน้า **ผู้ดูแลระบบ**
2. แท็บ **📍 จุดรับ** → เพิ่มจุดรับจริงของชุมชน (ระบบใหม่ไม่มีข้อมูลตัวอย่าง)
3. แท็บ **🏭 พาร์ทเนอร์** → เพิ่มบริษัทขนส่ง โรงงานรีไซเคิล และร้านซ่อม / Repair Café พร้อมเลขใบอนุญาต
4. ให้เจ้าหน้าที่ / คนขับ / โรงงาน / ร้านซ่อม ล็อกอินด้วยอีเมลของตัวเองหนึ่งครั้ง → แท็บ **👤 ผู้ใช้และสิทธิ์** ค้นหาอีเมล แล้วกำหนดบทบาท
5. Google: เพิ่มเว็บใน https://search.google.com/search-console แล้วส่ง `https://<โดเมน>/sitemap.xml`

## ข้อควรรู้

- **Render แพ็กเกจฟรี** หลับเมื่อไม่มีคนใช้ 15 นาที คนแรกที่เข้าจะรอ ~1 นาที และมีหน่วยความจำ 512 MB
  (เว็บ + API + AI รวมกันใช้ราว 250–400 MB) — ใช้งานจริงแนะนำอัปเกรดเป็น Starter ขึ้นไป
- **ความปลอดภัย**: ตารางทั้งหมดเปิด RLS และถอนสิทธิ์ `anon`/`authenticated` อัตโนมัติทุกครั้งที่ API เริ่ม
  จึงอ่าน/เขียนข้อมูลผ่าน Supabase Data API ด้วย anon key ไม่ได้ ทุกอย่างต้องผ่าน Go API ที่ตรวจสิทธิ์
- **การยืนยันตัวตน**: API ผูกบัญชีและให้สิทธิ์ผู้ดูแล (`ADMIN_EMAILS`) เฉพาะ session ที่ยืนยันด้วย OTP / magic link
  หรือที่ Supabase ระบุว่าอีเมลยืนยันแล้ว — สมัครด้วยรหัสผ่านโดยไม่ยืนยันอีเมลจะถูกปฏิเสธ ควรเปิด "Confirm email" ไว้เสมอ
- **ขีดจำกัดของ hash chain**: ตรวจจับการแก้ข้อมูลย้อนหลังที่ไม่ได้คำนวณ hash ใหม่ทั้งสาย แต่ผู้ที่มีสิทธิ์เขียนฐานข้อมูลโดยตรง
  ยังคำนวณสายใหม่ได้ ถ้าต้องการหลักฐานภายนอก ให้ส่งออก `lots.last_hash` ไปเก็บที่อื่นเป็นระยะ (เช่น อีเมลหรือ Google Sheet ของหน่วยงาน)
- **อัตราจำกัด AI สแกน**: 10 ครั้ง/นาทีต่อผู้ใช้หรือ IP และรวมผู้ไม่ล็อกอินไม่เกิน 120 ครั้ง/นาที (`TRUSTED_PROXY_HOPS=1` บน Render)
- AI service อยู่ใน container เดียวกับ API และต้องใช้ `VISION_TOKEN` ที่ Render สร้างให้อัตโนมัติ
- ตั้งโดเมนเอง: Render → e-loop → Settings → Custom Domains แล้วอัปเดต `NEXT_PUBLIC_SITE_URL`, `CORS_ORIGINS`, Supabase Site URL
- สำรองข้อมูล: Supabase แพ็กเกจฟรีไม่มี point-in-time recovery — ดาวน์โหลด backup เป็นระยะ หรืออัปเกรดเป็น Pro

## เรดาร์ขยะอันตราย: สิ่งที่ต้องตั้งหลัง deploy

1. ใส่ `FIRMS_MAP_KEY` ใน Render → e-loop → Environment (ไม่บังคับ แต่ถ้าไม่มี จะไม่มีจุดความร้อน)
2. ทะเบียนโรงงาน กรอ. (2,943 แห่ง) และจุดกลางตำบลโหลดอัตโนมัติตอนเริ่มระบบ ไม่ต้องตั้งค่า
3. กำหนดเจ้าหน้าที่ตรวจสอบ: ผู้ดูแลค้นหาผู้ใช้ แล้วตั้ง role เป็น `officer` พร้อมจังหวัด
   (`PATCH /api/v1/admin/users/{id}` ด้วย `{"role":"officer","officer_province":"ฉะเชิงเทรา"}`)
4. ผูกโรงงานรีไซเคิลกับทะเบียน กรอ.: `PATCH /api/v1/admin/organizations/{id}` ด้วย `{"facility_reg_no":"<เลขทะเบียน 14 หลัก>"}`
   ล็อตขยะอันตรายส่งได้เฉพาะโรงงานที่ผูกแล้วและใบอนุญาตรับขยะอันตราย
5. รูปจากการแจ้งเหตุเก็บในฐานข้อมูล (ลบ EXIF แล้ว) เห็นได้เฉพาะเจ้าหน้าที่จังหวัดนั้น
