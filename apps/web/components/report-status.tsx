import Link from "next/link";
import { getReportStatus } from "@/lib/server-api";

const STEPS = [
  { id: "received", title: "รับเรื่องแล้ว", text: "เรื่องถึงเจ้าหน้าที่ในจังหวัดแล้ว" },
  { id: "reviewing", title: "เจ้าหน้าที่กำลังดำเนินการ", text: "ดูหลักฐาน หรือลงพื้นที่ตรวจ" },
  { id: "closed", title: "ปิดเรื่อง", text: "เจ้าหน้าที่ตรวจและบันทึกผลแล้ว" },
] as const;

/** Public follow-up for one reference code: status only, no place, story or photos. */
export async function ReportStatus({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const r = await getReportStatus(code);
  if (r === undefined) {
    return <div className="card space-y-2 p-6 text-center" role="status"><p className="text-lg font-semibold">ตรวจสถานะไม่ได้ชั่วคราว</p><p className="text-base text-muted">กรุณาลองใหม่ภายหลัง</p></div>;
  }
  if (r === null) {
    return <div className="card space-y-3 p-6 text-center" role="status"><p className="text-lg font-semibold">ไม่พบรหัส {decodeURIComponent(code)}</p><p className="text-base text-muted">ตรวจตัวอักษรอีกครั้ง รหัสขึ้นต้นด้วย RP-</p><Link href="/" className="btn-ghost">กลับหน้าแรก</Link></div>;
  }
  const at = STEPS.findIndex((s) => s.id === r.status);
  const day = new Date(r.created_on).toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" });
  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <p className="text-sm font-semibold text-signal">เรื่องที่แจ้ง</p>
        <h1 className="mono-code text-[28px] text-brand-strong">{r.code}</h1>
        <p className="text-base text-muted">{r.kind_label} · จ.{r.province} · แจ้งเมื่อ {day}</p>
      </header>
      <ol className="space-y-0" aria-label="ความคืบหน้า">
        {STEPS.map((s, i) => (
          <li key={s.id} className="flex gap-3" aria-current={i === at ? "step" : undefined}>
            <span className="flex flex-col items-center">
              <span className={`h-7 w-7 rounded-full ${i < at ? "bg-success" : i === at ? "border-4 border-signal-soft bg-signal" : "border-[3px] border-line"}`} aria-hidden />
              {i < STEPS.length - 1 && <span className={`w-[3px] flex-1 ${i < at ? "bg-success" : "bg-line"}`} style={{ minHeight: 28 }} aria-hidden />}
            </span>
            <span className="pb-4"><strong className={`block ${i <= at ? "text-brand-strong" : "text-muted"}`}>{s.title}</strong><span className="text-sm text-muted">{s.text}</span></span>
          </li>
        ))}
      </ol>
      <p className="rounded-[12px] bg-surface-2 p-3 text-sm text-muted">เพื่อความปลอดภัยของผู้แจ้ง หน้านี้ไม่แสดงตำแหน่ง รูป หรือเรื่องที่เล่า</p>
    </div>
  );
}
