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
| `PATHUMMA_API_KEY` | คีย์จาก AI for Thai (aiforthai.in.th) ใช้กับแชตบอตและ "AI ช่วยกรอก" ในหน้าแจ้งเหตุ |
| `AIFORTHAI_API_KEY` | คีย์ AI for Thai ตัวเดียวกัน ใช้ถอดเสียง "อัดเสียงเล่า" ด้วย Partii (`https://api.aiforthai.in.th/partii-webapi`) ถ้าไม่ตั้ง API ใช้ `PATHUMMA_API_KEY` แทน ถ้าไม่มีทั้งคู่ การถอดเสียงตอบ 503 และผู้แจ้งพิมพ์เล่าแทนได้ |
| `GEMINI_API_KEY` | คีย์จาก Google AI Studio ใช้สำรองเมื่อ Pathumma ล่ม (ถ้าไม่มีคีย์ใดเลย แชตบอตตอบจากคู่มือในระบบ) และเป็น AI ตัวเดียวที่ "อ่านใบกำกับ/ใบอนุญาต" จากรูป (`POST /api/v1/docs/extract`) **หมายเหตุ:** log ก่อนหน้าแสดงว่า Google ปฏิเสธคีย์ที่ตั้งไว้ตอนนี้ เจ้าของระบบต้องสร้างคีย์ใหม่ที่ aistudio.google.com/apikey แล้วตั้งใน Render ระหว่างนี้การอ่านรูปตอบ 503 และผู้ใช้พิมพ์ข้อมูลเองได้ |
| `FIRMS_MAP_KEY` | คีย์ฟรีจาก NASA FIRMS (firms.modaps.eosdis.nasa.gov/api/map_key) ดึงจุดความร้อนจากดาวเทียมทุก 3 ชั่วโมง ถ้าไม่ใส่ เรดาร์ยังรับแจ้งเหตุและสัญญาณห่วงโซ่ได้ แต่ไม่มีจุดความร้อน |
| `SENTINEL_AUTO` | `true` ให้ API ตรวจภาพ Sentinel-2 ก่อน–หลังสำหรับจุดสัญญาณล่าสุดไม่เกิน 3 จุดทุก 24 ชั่วโมง ผ่าน Earth Search; หากภาพเมฆบังหรืออ่านไม่ได้จะข้ามโดยไม่สร้างสัญญาณ (ค่าเริ่มต้น `false` นอก Render Blueprint) |
| `AIR_ENABLED` | ค่าเริ่มต้นเปิด (`true`) ไม่ต้องใช้คีย์: ทุก 1 ชั่วโมง API ดึง PM2.5 ของทุกสถานีจาก Air4Thai (กรมควบคุมมลพิษ) และลมรายชั่วโมงจาก Open-Meteo เก็บไว้ 60 วันในตาราง `air_readings` เมื่อสถานีหนึ่งมีค่าฝุ่นพุ่งตอนกลางคืน (20:00–05:00, z ≥ 3.5 เทียบชั่วโมงเดียวกันย้อนหลัง 30 วัน และเกิน 37.5 µg/m³ โดยไม่ใช่หมอกควันทั้งวันหรือทั้งภูมิภาค) จะเพิ่มสัญญาณให้โรงงานที่อยู่ต้นลมในรัศมี 5 กม. ถ้าแหล่งข้อมูลล่ม API ทำงานต่อตามปกติ ตั้ง `false` เพื่อปิด |
| `MODEL_SCORES_TOKEN` | รหัสลับที่เครื่องให้คะแนนโมเดล multimodal ใช้ส่งคะแนนทดลองเข้า `POST /api/v1/internal/model-scores` ถ้าไม่ใส่ endpoint นี้ปิดอยู่ คะแนนแสดงให้เจ้าหน้าที่ในหน้าเคสเท่านั้นและไม่ใช้จัดคิว ตั้งค่าเองใน Render และเครื่องให้คะแนน ห้ามใส่ใน repository หรือแชต |
| `SIGNALS_TOKEN` | รหัสลับของงานสแกน Sentinel-2 รายวันบน GitHub Actions (ดูย่อหน้า "สแกนภาพดาวเทียมรายวัน" ด้านล่าง) เปิด `GET /api/v1/internal/signals/targets` และ `POST /api/v1/internal/signals` (ส่งในหัว `X-Signals-Token`) ถ้าไม่ใส่ทั้งสอง endpoint ปิดอยู่ (404) สร้างค่าสุ่มยาว ๆ เช่น `openssl rand -hex 32` แล้วใส่ค่าเดียวกันใน Render และ GitHub secret ห้ามใส่ใน repository หรือแชต |
| `LINE_CHANNEL_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN` | บอตรับแจ้งเหตุผ่าน LINE OA (ช่อง Messaging API แยกจาก LINE Login ข้อ 9 และใช้ค่าคนละชุด) ดูย่อหน้า "แจ้งเหตุผ่าน LINE OA" ด้านล่าง ถ้าไม่ใส่ครบทั้งคู่ `POST /api/v1/line/webhook` ปิดอยู่ (404) ห้ามใส่ใน repository หรือแชต |
| `PUBLIC_WEB_URL` | (ไม่บังคับ) URL เว็บที่ใช้ในลิงก์ติดตามสถานะที่บอต LINE ตอบกลับ ถ้าไม่ใส่ใช้ `NEXT_PUBLIC_SITE_URL` |

แชตบอตถาม Pathumma ก่อน ถ้า Pathumma ล่มหรือยังไม่มีคีย์จะใช้ Gemini แทน และถ้าไม่มีทั้งคู่จะตอบจากคู่มือในระบบ บริการภาพ (Rust) ตรวจเฉพาะคุณภาพรูปที่ประชาชนแจ้ง (มืด เบลอ เล็กเกินไป) โดยไม่ใช้ AI ห้ามใส่คีย์ใน repository หรือแชต

"เล่าเหตุการณ์" ในหน้าแจ้งเหตุ: ผู้แจ้งพิมพ์หรืออัดเสียงได้ไม่เกิน 60 วินาที เบราว์เซอร์แปลงเสียงเป็น WAV 16 kHz โมโนก่อนส่ง (ไม่ต้องติดตั้ง ffmpeg บนเซิร์ฟเวอร์) `POST /api/v1/reports/transcribe` ส่งเสียงต่อให้ Partii ด้วย `AIFORTHAI_API_KEY` (รับเฉพาะ WAV ไม่เกิน 2 MB และไม่เก็บไฟล์เสียง) แล้ว `POST /api/v1/reports/extract` ใช้ Pathumma (สำรองด้วย Gemini) แยกชนิดเหตุ สถานที่ เวลา ทะเบียนรถ กลิ่นหรือสี ออกมาเป็นคำแนะนำ ผู้แจ้งต้องตรวจและแก้เอง ระบบไม่ส่งเรื่องให้เอง ทั้งสอง endpoint จำกัด 10 ครั้งต่อ 10 นาทีต่อ IP ถ้า AI ล่มจะตอบ 503 และฟอร์มยังส่งได้ตามปกติ เรื่องที่เล่าเก็บในช่อง `story` ของรายงานเดิม เห็นเฉพาะเจ้าหน้าที่ ไม่แสดงบนแผนที่สาธารณะ

"อ่านใบกำกับ/ใบอนุญาต" (หน้าจุดและหน้าเคสของเจ้าหน้าที่): `POST /api/v1/docs/extract` (เจ้าหน้าที่ตรวจสอบและผู้ดูแล; 20 ครั้งต่อ 10 นาทีต่อบัญชี; รูป JPEG/PNG/WebP คำขอไม่เกินหนึ่งในสามของขนาดคำขอแจ้งเหตุ คือ 3 MB แบบ base64) ส่งรูปให้ Gemini `generateContent` แบบ inline พร้อม `responseMimeType: application/json` และ response schema แล้วเซิร์ฟเวอร์ตรวจรูปแบบเอง (เลขทะเบียน 14 หลักหรือแบบเก่าตามทะเบียน กรอ., รหัสของเสีย 6 หลัก, น้ำหนักมากกว่า 0, วันที่ ISO) ช่องที่น่าสงสัยอยู่ใน `unsure` ช่องที่เอกสารไม่มีเป็น null ไม่เดา ขั้นนี้ไม่เก็บรูปและไม่เก็บผล ไม่ใช้ Pathumma เพราะยังไม่พบ API ถามตอบจากภาพของ AI for Thai ที่มีเอกสารยืนยัน `POST /api/v1/docs/confirm` รับช่องที่ผู้ใช้ตรวจแล้ว (+ `image_sha256`) เทียบกับทะเบียนโรงงาน กรอ. เท่านั้น: ไม่พบเลขทะเบียนโรงงาน (`facility_not_registered`), โรงงานถูกถอนทะเบียน (`facility_delisted`), ไม่พบผู้รับในทะเบียน (`receiver_not_registered`), ผู้รับไม่มีใบอนุญาตรับของเสียอันตราย (`receiver_unlicensed`) ข้อที่ชี้ไปที่โรงงานในทะเบียนเป็นสัญญาณ `doc_mismatch` (น้ำหนักความเสี่ยงต่ำ) ที่โรงงานนั้น ข้อที่ไม่พบในทะเบียนเก็บไว้ในบันทึกอย่างเดียว ทุกครั้งเก็บบันทึกในตาราง `doc_checks` (ผู้ตรวจ เวลา ช่องที่ยืนยัน SHA-256 ของรูป ผลตรวจ) เจ้าหน้าที่ส่งสัญญาณได้เฉพาะโรงงานในจังหวัดของตน

สแกนภาพดาวเทียมรายวัน (GitHub Actions, นอก Render): `.github/workflows/daily-sentinel.yml` รันทุกวัน 02:30 UTC (09:30 น. เวลาไทย) และกดรันเองได้ที่แท็บ Actions → daily-sentinel → Run workflow (เลือก dry run เพื่อดูผลโดยไม่ส่ง) งานนี้ขอรายชื่อพื้นที่เสี่ยงสูงสุด 20 จุดจาก `GET /api/v1/internal/signals/targets` (ได้แค่รหัสพื้นที่และพิกัด ไม่มีชื่อโรงงาน) หาคู่ภาพ Sentinel-2 L2A ก่อน–หลังบน tile เดียวกันห่างกัน 5–45 วันจาก Earth Search คำนวณ dNBR, dBSI และ dNDVI ในกรอบ 1×1 กม. โดยตัดพิกเซลเมฆ/เงาเมฆด้วย SCL (ต้องเห็นชัดอย่างน้อย 70%) แล้วส่งจุดที่เปลี่ยนชัดเจนเข้า `POST /api/v1/internal/signals` เป็นสัญญาณ `satellite_change` (ส่งซ้ำได้ ระบบนับหนึ่งครั้งต่อคู่ภาพต่อพื้นที่) สัญญาณนี้บอกแค่ว่าพื้นที่เปลี่ยน ไม่ใช่ข้อสรุปว่ามีการลักลอบทิ้ง ตั้งค่า:
   1. Render → Environment ใส่ `SIGNALS_TOKEN`
   2. GitHub → repo → Settings → Secrets and variables → Actions → New repository secret: `SIGNALS_TOKEN` (ค่าเดียวกับบน Render) และ `API_URL` (URL ของบริการ เช่น `https://e-loop.onrender.com` ต้องเป็น https) workflow ไม่พิมพ์ค่า secret ออก log
   3. ถ้า repo ยังไม่เปิด Actions ให้เปิดที่แท็บ Actions ก่อน (ไฟล์ workflow อยู่ใน repo แล้ว) ทดสอบในเครื่องได้ด้วย `cd services/thai-ai && SIGNALS_TOKEN=... API_URL=http://localhost:8080 python3 daily_sentinel.py --dry-run` (ต้องมี numpy + rasterio)
   งานเดิมใน API (`SENTINEL_AUTO`, ไม่เกิน 3 จุดต่อวัน) ยังใช้ได้ เมื่อ GitHub Actions ทำงานแล้วจะตั้ง `SENTINEL_AUTO=false` เพื่อลดภาระเครื่อง Render ฟรีก็ได้

แจ้งเหตุผ่าน LINE OA: ผู้แจ้งพิมพ์เล่าเหตุการณ์ → เลือกชนิดเหตุจากปุ่ม (เผาขยะ ถังสารเคมี/กองขยะ รถขนขยะ กลิ่นเหม็น) → กด "ส่งตำแหน่ง" ปักหมุด → ส่งรูปได้ไม่เกิน 3 รูป (ไม่บังคับ JPEG/PNG ไม่เกิน 5 MB ต่อรูป ระบบลบ EXIF) → กด "ส่งเรื่อง" ระบบสร้างรายงานผ่านเส้นทางเดียวกับหน้าเว็บ (ส่งต่อจังหวัด รวมเรื่องที่อยู่ใกล้กัน รูปเห็นเฉพาะเจ้าหน้าที่ จำกัด 5 เรื่องต่อ 10 นาทีต่อผู้แจ้ง) แล้วตอบรหัส `RP-xxxx-xx` พร้อมลิงก์ `<เว็บ>/report/<รหัส>` พิมพ์ "ยกเลิก" ได้ทุกขั้น รายงานเป็นแบบไม่ระบุตัวตนเสมอ ไม่เก็บ userId ของ LINE (ใช้แค่ค่า hash ที่มีกุญแจไว้นับการจำกัดความถี่) บทสนทนาเก็บในหน่วยความจำของ API 15 นาที ถ้า API รีสตาร์ตระหว่างคุย ผู้แจ้งต้องเริ่มใหม่ ตั้งค่า:
   1. https://developers.line.biz/console → Provider เดิม → สร้าง channel แบบ **Messaging API** (ผูกกับ LINE Official Account)
   2. แท็บ Basic settings → **Channel secret** ใส่เป็น `LINE_CHANNEL_SECRET` ใน Render; แท็บ Messaging API → **Channel access token (long-lived)** กด Issue แล้วใส่เป็น `LINE_CHANNEL_ACCESS_TOKEN`
   3. แท็บ Messaging API → Webhook URL: `https://<api>/api/v1/line/webhook` (บริการเดียวบน Render คือ `https://e-loop.onrender.com/api/v1/line/webhook`) → กด Verify ต้องสำเร็จ → เปิด **Use webhook**
   4. LINE Official Account Manager → ปิด Auto-reply messages และ Greeting ของระบบ (บอตตอบเอง)

   ถ้า Render ตั้ง URL ต่างจากที่กรอก (เช่นมีตัวเลขต่อท้าย) ให้แก้ `NEXT_PUBLIC_SITE_URL` / `CORS_ORIGINS` เป็น URL จริง
   แล้วกด **Manual Deploy** (ค่า `NEXT_PUBLIC_*` ถูกฝังตอน build)
4. build ครั้งแรกใช้เวลา ~10–15 นาที (คอมไพล์ Go + Rust + Next.js) แล้วเปิด `https://<บริการ>.onrender.com/healthz` ต้องได้ `{"status":"ok"}`

> แยกเป็น 3 บริการภายหลังได้ (มี `services/api/Dockerfile` และ `services/vision/Dockerfile` อยู่แล้ว) เมื่อมีผู้ใช้มากขึ้นจนต้องขยายแยกกัน

## 3. เริ่มใช้งาน

1. เปิดเว็บ → **เข้าสู่ระบบ** ด้วยอีเมลที่อยู่ใน `ADMIN_EMAILS` → ระบบพาไปหน้า **ผู้ดูแลระบบ**
2. ให้เจ้าหน้าที่ อปท./จังหวัด ล็อกอินด้วยอีเมลของตัวเองหนึ่งครั้ง → แท็บ **ผู้ใช้และสิทธิ์** ค้นหาอีเมล แล้วตั้งบทบาท
   **เจ้าหน้าที่ตรวจสอบ** พร้อมจังหวัด (ชื่อจังหวัดภาษาไทย เช่น ฉะเชิงเทรา) บทบาทมีแค่ ประชาชน เจ้าหน้าที่ตรวจสอบ ผู้ดูแลระบบ
3. Google: เพิ่มเว็บใน https://search.google.com/search-console แล้วส่ง `https://<โดเมน>/sitemap.xml`

## ข้อควรรู้

- **Render แพ็กเกจฟรี** หลับเมื่อไม่มีคนใช้ 15 นาที คนแรกที่เข้าจะรอ ~1 นาที และมีหน่วยความจำ 512 MB
  (เว็บ + API + AI รวมกันใช้ราว 250–400 MB) — ใช้งานจริงแนะนำอัปเกรดเป็น Starter ขึ้นไป
- **ความปลอดภัย**: ตารางทั้งหมดเปิด RLS และถอนสิทธิ์ `anon`/`authenticated` อัตโนมัติทุกครั้งที่ API เริ่ม
  จึงอ่าน/เขียนข้อมูลผ่าน Supabase Data API ด้วย anon key ไม่ได้ ทุกอย่างต้องผ่าน Go API ที่ตรวจสิทธิ์
- **การยืนยันตัวตน**: API ผูกบัญชีและให้สิทธิ์ผู้ดูแล (`ADMIN_EMAILS`) เฉพาะ session ที่ยืนยันด้วย OTP / magic link
  หรือที่ Supabase ระบุว่าอีเมลยืนยันแล้ว — สมัครด้วยรหัสผ่านโดยไม่ยืนยันอีเมลจะถูกปฏิเสธ ควรเปิด "Confirm email" ไว้เสมอ
- **ขีดจำกัดของ hash chain ของเคส**: ตรวจจับการแก้บันทึกเคสย้อนหลังที่ไม่ได้คำนวณ hash ใหม่ทั้งสาย แต่ผู้ที่มีสิทธิ์เขียนฐานข้อมูลโดยตรง
  ยังคำนวณสายใหม่ได้ ถ้าต้องการหลักฐานภายนอก ให้ส่งออก `cases.last_hash` ไปเก็บที่อื่นเป็นระยะ (เช่น อีเมลหรือ Google Sheet ของหน่วยงาน)
- **อัตราจำกัด**: แจ้งเหตุ 5 ครั้ง/10 นาที และแชต 8 ครั้ง/10 นาทีต่อ IP (`TRUSTED_PROXY_HOPS=1` บน Render)
- บริการตรวจคุณภาพรูป (Rust) อยู่ใน container เดียวกับ API และต้องใช้ `VISION_TOKEN` ที่ Render สร้างให้อัตโนมัติ
- ตั้งโดเมนเอง: Render → e-loop → Settings → Custom Domains แล้วอัปเดต `NEXT_PUBLIC_SITE_URL`, `CORS_ORIGINS`, Supabase Site URL
- สำรองข้อมูล: Supabase แพ็กเกจฟรีไม่มี point-in-time recovery — ดาวน์โหลด backup เป็นระยะ หรืออัปเกรดเป็น Pro

## เรดาร์ขยะอันตราย: สิ่งที่ต้องตั้งหลัง deploy

1. ใส่ `FIRMS_MAP_KEY` ใน Render → e-loop → Environment (ไม่บังคับ แต่ถ้าไม่มี จะไม่มีจุดความร้อน)
2. ทะเบียนโรงงาน กรอ. (2,943 แห่ง) และจุดกลางตำบลโหลดอัตโนมัติตอนเริ่มระบบ ไม่ต้องตั้งค่า
3. กำหนดเจ้าหน้าที่ตรวจสอบ: ผู้ดูแลค้นหาผู้ใช้ แล้วตั้ง role เป็น `officer` พร้อมจังหวัด
   (`PATCH /api/v1/admin/users/{id}` ด้วย `{"role":"officer","officer_province":"ฉะเชิงเทรา"}`)
4. รูปจากการแจ้งเหตุเก็บในฐานข้อมูล (ลบ EXIF แล้ว) เห็นได้เฉพาะเจ้าหน้าที่จังหวัดนั้น
