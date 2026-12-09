# Over-Loop (โอเวอร์ลูป) — เรดาร์ลักลอบทิ้งและเผาของเสียอันตราย

ประชาชนแจ้งเหตุเผาขยะ ถังสารเคมี กองขยะ หรือรถขนขยะต้องสงสัยได้โดยไม่ต้องสมัครสมาชิก (ผ่านเว็บหรือ LINE OA เล่าเป็นข้อความหรือเสียงได้)
ระบบรวมจุดความร้อนจากดาวเทียม (NASA FIRMS) ภาพ Sentinel-2 ค่า PM2.5 กลางคืนกับทิศลม ทะเบียนโรงงาน กรอ. และใบกำกับ/ใบอนุญาตที่เจ้าหน้าที่อ่านด้วย AI
มาจัดลำดับพื้นที่ที่ควรตรวจในแต่ละจังหวัด AI แค่จัดลำดับ เจ้าหน้าที่ตรวจหลักฐานและเป็นผู้ตัดสิน หน้าสาธารณะไม่กล่าวหาโรงงานที่มีชื่อ
แนวทางของผลิตภัณฑ์: [docs/PRODUCT_DIRECTION.md](docs/PRODUCT_DIRECTION.md)

| ส่วน | ภาษา | โฟลเดอร์ | พอร์ต dev |
|---|---|---|---|
| เว็บ (SSR/SEO) | TypeScript · Next.js 16 + Tailwind 4 | `apps/web` | 3100 |
| API หลัก | Go · chi + pgx | `services/api` | 8080 |
| ตรวจคุณภาพรูปแจ้งเหตุ | Rust · axum + image | `services/vision` | 8090 |
| ฐานข้อมูล | PostgreSQL + PostGIS (โปรดักชัน: Supabase) | — | 5432 |

**Deploy จริง (Supabase + Render บริการเดียว ผ่าน `Dockerfile` ที่ root): ดู [docs/DEPLOY.md](docs/DEPLOY.md)**

## บทบาทผู้ใช้
| บทบาท | หน้า | ทำอะไร |
|---|---|---|
| ประชาชน (ไม่ต้องล็อกอิน) | `/report`, `/report/RP-…`, `/radar`, `/help`, `/chat` | แจ้งเหตุ ติดตามเรื่องด้วยรหัส RP ดูแผนที่จุดสัญญาณ ถามผู้ช่วย |
| เจ้าหน้าที่ตรวจสอบ (อปท./จังหวัด) | `/desk` | พื้นที่ที่ควรตรวจในจังหวัดตัวเอง เรื่องจากประชาชน เปิดเคสและบันทึกผล อ่านใบกำกับ/ใบอนุญาตเทียบทะเบียน กรอ. |
| ผู้ดูแล | `/admin` (+ `/desk` ทุกจังหวัด) | กำหนดบทบาทผู้ใช้และจังหวัดของเจ้าหน้าที่ ดูความพร้อมของข้อมูลฝึก AI |

มีแค่ 3 บทบาท: `citizen`, `officer`, `admin`

## รันบนเครื่อง (macOS)

```bash
brew install go postgresql@18 postgis rustup node
brew services run postgresql@18
createdb ecocycle
```

```bash
cd services/vision && cargo build --release && PORT=8090 VISION_TOKEN=local-dev-token ./target/release/ecocycle-vision
```

```bash
cd services/api && go run ./cmd/api   # อ่านค่าจาก env — ดู services/api/.env.example
# ตัวอย่าง: AUTH_MODE=dev VISION_TOKEN=local-dev-token CORS_ORIGINS=http://localhost:3100 go run ./cmd/api
```

```bash
cd apps/web && npm install && NEXT_PUBLIC_API_URL=http://localhost:8080 npx next dev -p 3100
```

API รัน migration ให้อัตโนมัติ ในโหมด dev จะใส่ข้อมูลตัวอย่าง (`SEED_DEMO=true`) และบัญชีทดลอง
(ล็อกอินด้วยเบอร์ ไม่มี OTP): `0800000003` ประชาชน · `0800000007` เจ้าหน้าที่ อบต. (ฉะเชิงเทรา) · `0800000001` ผู้ดูแล

ระบบรีไซเคิลขยะอิเล็กทรอนิกส์เดิมและสายรับ-ส่งล็อตของเสียอันตรายถูกถอดออกทั้งหมด
migration `0031_drop_legacy_recycling.sql` ลบตารางและคอลัมน์เดิมออกจากฐานข้อมูลถาวร (ไฟล์ seed เก่ายังอยู่ เพราะ migrator จำตามชื่อไฟล์)

## ทดสอบ
```bash
cd services/api && go run ./cmd/resettestdb && go test ./...   # integration test กับ Postgres; ล้างฐาน ecocycle_test ก่อนทุกครั้ง
cd services/vision && cargo test
cd apps/web && npx tsc --noEmit && npx eslint . && npx next build
```

## ตัวแปรสภาพแวดล้อม
| ตัวแปร | บริการ | ค่าเริ่มต้น / หมายเหตุ |
|---|---|---|
| `DATABASE_URL` | api | `postgres://localhost:5432/ecocycle?sslmode=disable` |
| `AUTH_MODE` | api | `dev` (เบอร์โทร ไม่มี OTP) · `supabase` (โปรดักชัน) |
| `SUPABASE_URL` | api | `https://<ref>.supabase.co` เมื่อ `AUTH_MODE=supabase` |
| `SUPABASE_JWT_SECRET` | api | เฉพาะโปรเจกต์เก่าที่ยังใช้ HS256 |
| `ADMIN_EMAILS` | api | อีเมลที่ได้สิทธิ์ผู้ดูแลเมื่อล็อกอินครั้งแรก |
| `SEED_DEMO` | api | `true` ในโหมด dev, `false` ในโหมด supabase |
| `VISION_URL`, `VISION_TOKEN` | api, vision | URL ของ vision + รหัสลับร่วม |
| `CORS_ORIGINS` | api | origin ของเว็บ คั่นด้วย `,` |
| `PATHUMMA_API_KEY` | api | คีย์ AI for Thai สำหรับแชตบอต; ตั้งใน Render Environment เท่านั้น |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | api | แชตบอตสำรอง และอ่านใบกำกับ/ใบอนุญาตจากรูป (`POST /api/v1/docs/extract`, ยืนยันและตรวจกับทะเบียนที่ `POST /api/v1/docs/confirm`); ไม่มีคีย์ แชตบอตตอบจากคู่มือในระบบ และการอ่านรูปตอบ 503 ให้พิมพ์เอง |
| `NEXT_PUBLIC_API_URL`, `API_URL_INTERNAL` | web | `http://localhost:8080` |
| `NEXT_PUBLIC_SITE_URL` | web | ใช้ใน sitemap / canonical / JSON-LD |
| `NEXT_PUBLIC_AUTH_MODE`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | web | ล็อกอินอีเมล OTP |
