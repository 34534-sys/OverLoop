import Link from "next/link";
import { LocateFixed, MapPin } from "lucide-react";
import { getDropPointsOrNull } from "@/lib/server-api";
import { nf, soonestOpening } from "@/lib/format";
import { PointsMap } from "./mini-map";

/** Home: every open drop point on a map, shown straight away, plus one big "near me" button. */
export async function HomeMap() {
  const points = await getDropPointsOrNull();
  if (points === null) {
    return <div className="card space-y-3 p-6 text-center" role="status">
      <span className="icon-tile mx-auto h-14 w-14"><MapPin size={28} aria-hidden /></span>
      <p className="text-lg font-semibold">ตรวจสถานะจุดรับไม่ได้ชั่วคราว</p>
      <p className="text-base text-muted">กรุณาลองใหม่ภายหลัง และอย่าเพิ่งเดินทางไปจุดรับ</p>
      <Link href="/guide" className="btn-ghost">ดูวิธีเตรียมของ</Link>
    </div>;
  }
  if (points.length === 0) {
    return (
      <div className="card space-y-3 p-6 text-center" role="status">
        <span className="icon-tile mx-auto h-14 w-14"><MapPin size={28} aria-hidden /></span>
        <p className="text-lg font-semibold">ตอนนี้ยังไม่มีจุดรับที่เปิดในระบบ</p>
        <p className="text-base text-muted">เตรียมของไว้ก่อนได้ แล้วกลับมาดูอีกครั้งก่อนเดินทาง</p>
        <Link href="/guide" className="btn-ghost">ดูวิธีเตรียมของ</Link>
      </div>
    );
  }
  const open = points.filter((p) => p.open_now).length;
  const soonest = open === 0 ? soonestOpening(points) : null;
  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-[20px] border border-line">
        <PointsMap points={points} height={340} />
      </div>
      <p className="text-base text-muted">มีจุดรับ {nf(points.length)} จุด · เปิดอยู่ตอนนี้ {nf(open)} จุด</p>
      {open === 0 && soonest && <p className="text-lg font-semibold">เปิดเร็วที่สุด: {soonest.name} — {soonest.label}</p>}
      <Link href="/drop-points?near=1" className="btn-primary btn-lg w-full sm:w-auto"><LocateFixed size={22} aria-hidden /> หาจุดรับใกล้ฉัน</Link>
    </div>
  );
}
