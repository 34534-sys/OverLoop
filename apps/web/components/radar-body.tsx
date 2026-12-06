import Link from "next/link";
import { Radar } from "lucide-react";
import { getPublicRadar } from "@/lib/server-api";
import { provinceRows } from "@/lib/signals";
import { SignalMapLazy } from "./signal-map-lazy";
import { SignalLegend } from "./signal-legend";

const RANGES = [7, 30, 90] as const;
type Search = Promise<Record<string, string | string[] | undefined>>;

/** The page body reads the request (range) and the API, so it streams inside Suspense. */
export async function RadarBody({ searchParams }: { searchParams: Search }) {
  const raw = Number((await searchParams).days);
  const days = (RANGES as readonly number[]).includes(raw) ? raw : 30;
  const map = await getPublicRadar(days);
  const nf = new Intl.NumberFormat("th-TH");

  const total = map ? map.provinces.reduce((n, p) => n + p.cells, 0) : 0;
  const closed = map ? map.provinces.reduce((n, p) => n + p.closed, 0) : 0;

  return (
    <div className="mx-auto max-w-6xl px-4 pb-10">
      <header className="pt-8 pb-6 md:pt-12 md:pb-8">
        <span className="eyebrow-caps">เรดาร์สาธารณะ</span>
        <h1 className="mt-2 mb-3 text-[38px] leading-[1.13] font-bold tracking-[-0.05em] text-brand-strong md:text-[56px]">จุดสัญญาณขยะอันตราย</h1>
        <p className="lede">รวมไฟจากดาวเทียมและเรื่องที่ประชาชนแจ้ง จุดบนแผนที่คือ “ที่ควรตรวจ” ไม่ใช่คำตัดสินว่าใครผิด</p>
      </header>
      <div className="grid gap-6 lg:grid-cols-[1.15fr_0.85fr]">
        <section aria-label="แผนที่" className="space-y-3">
          {map === null ? (
            <div className="card space-y-2 p-8 text-center" role="status">
              <span className="icon-tile mx-auto h-14 w-14"><Radar size={28} aria-hidden /></span>
              <p className="text-lg font-semibold">โหลดข้อมูลไม่ได้ชั่วคราว</p>
              <p className="text-base text-muted">กรุณาลองใหม่ภายหลัง ระหว่างนี้ยังแจ้งเหตุได้ตามปกติ</p>
            </div>
          ) : map.cells.length === 0 ? (
            <div className="card space-y-2 p-8 text-center" role="status">
              <span className="icon-tile mx-auto h-14 w-14"><Radar size={28} aria-hidden /></span>
              <p className="text-lg font-semibold">ช่วง {days} วันนี้ยังไม่มีจุดสัญญาณ</p>
            </div>
          ) : (
            <div className="h-[420px] overflow-hidden rounded-[24px] border border-line md:h-[600px]"><SignalMapLazy cells={map.cells} height={600} /></div>
          )}
          <SignalLegend />
          <p className="rounded-r-[10px] border-l-4 border-signal bg-signal-soft p-3 text-sm text-ink">ตำแหน่งบนแผนที่นี้คลาดเคลื่อนราว 1 กม. เพื่อปกป้องผู้แจ้ง · ไม่แสดงชื่อโรงงานหรือชื่อผู้แจ้ง · ไฟจากดาวเทียมอาจเป็นการเผาในไร่นา</p>
        </section>
        <aside className="space-y-6 rounded-[24px] bg-surface p-5 shadow-[0_15px_40px_rgb(16_46_32/6%)] md:p-7">
          <div role="group" aria-label="ช่วงเวลา" className="grid grid-cols-3 rounded-full bg-surface-2 p-1">
            {RANGES.map((d) => (
              <Link key={d} href={`/radar?days=${d}`} aria-current={d === days ? "page" : undefined}
                className={`flex min-h-11 items-center justify-center rounded-full text-base font-semibold ${d === days ? "bg-brand text-on-brand" : "text-muted"}`}>
                {d} วัน
              </Link>
            ))}
          </div>
          {map && (
            <section aria-labelledby="radar-summary">
              <span id="radar-summary" className="eyebrow-caps">ภาพรวม {days} วัน</span>
              <dl className="mt-3 grid grid-cols-3 gap-4">
                {[[total, "จุดสัญญาณ"], [map.provinces.length, "จังหวัด"], [closed, "ปิดเรื่องแล้ว"]].map(([n, label]) => (
                  <div key={label} className="flex flex-col-reverse border-t border-line pt-2">
                    <dt className="text-sm text-muted">{label}</dt>
                    <dd className="text-[34px] leading-tight font-bold text-brand-strong tabular-nums md:text-[40px]">{nf.format(Number(n))}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {map && map.provinces.length > 0 && (
            <table className="w-full text-base">
              <caption className="mb-2 text-left font-semibold text-brand-strong">รายจังหวัด</caption>
              <thead><tr className="border-b border-line text-sm text-muted"><th scope="col" className="py-2 text-left font-semibold">จังหวัด</th><th scope="col" className="py-2 text-right font-semibold">จุด</th><th scope="col" className="py-2 text-right font-semibold">ปิดแล้ว</th></tr></thead>
              <tbody>
                {provinceRows(map.provinces).slice(0, 15).map((p) => (
                  <tr key={p.province} className="border-b border-line/60">
                    <th scope="row" className="py-2 text-left font-normal">{p.province}<span className="mt-1 block h-1.5 rounded-full bg-signal/80" style={{ width: `${Math.max(p.share * 100, 6)}%` }} aria-hidden /></th>
                    <td className="py-2 text-right font-semibold text-brand-strong tabular-nums">{nf.format(p.cells)}</td>
                    <td className="py-2 text-right tabular-nums">{nf.format(p.closed)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="text-base text-muted">สัญญาณช่วยให้เจ้าหน้าที่จัดคิวลงตรวจ ไม่ได้ยืนยันว่าพื้นที่หรือสถานประกอบการใดกระทำผิด</p>
          <Link href="/report" className="btn-signal btn-lg w-full">แจ้งเหตุในพื้นที่ของคุณ</Link>
        </aside>
      </div>
    </div>
  );
}
