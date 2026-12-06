import Link from "next/link";
import { Radar } from "lucide-react";
import { getPublicRadar } from "@/lib/server-api";
import { SignalMapLazy } from "./signal-map-lazy";
import { SignalLegend } from "./signal-legend";

/** Home: the last week's public signal cells, or an honest status when there is nothing to show. */
export async function HomeSignals() {
  const map = await getPublicRadar(7);
  if (map === null) {
    return <div className="card space-y-2 p-6 text-center" role="status">
      <span className="icon-tile mx-auto h-14 w-14"><Radar size={28} aria-hidden /></span>
      <p className="text-lg font-semibold">โหลดแผนที่สัญญาณไม่ได้ชั่วคราว</p>
      <p className="text-base text-muted">ยังแจ้งเหตุได้ตามปกติ</p>
    </div>;
  }
  if (map.cells.length === 0) {
    return <div className="card space-y-2 p-6 text-center" role="status">
      <span className="icon-tile mx-auto h-14 w-14"><Radar size={28} aria-hidden /></span>
      <p className="text-lg font-semibold">7 วันที่ผ่านมายังไม่มีจุดสัญญาณ</p>
      <p className="text-base text-muted">ถ้าคุณเห็นการเผาหรือทิ้งขยะอันตราย <Link href="/report" className="font-semibold text-signal underline underline-offset-4">แจ้งเหตุได้ที่นี่</Link></p>
    </div>;
  }
  return (
    <div className="space-y-3">
      <div className="h-[340px] overflow-hidden rounded-[20px] border border-line"><SignalMapLazy cells={map.cells} height={340} /></div>
      <SignalLegend />
    </div>
  );
}
