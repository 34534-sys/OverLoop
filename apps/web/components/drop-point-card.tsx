import Link from "next/link";
import { Clock, Navigation, Phone } from "lucide-react";
import type { DropPoint } from "@/lib/types";
import { directionsUrl, loadLabel, openingStatus, summarizeHours } from "@/lib/format";

export function LoadBar({ percent }: { percent: number }) {
  const full = percent >= 90;
  const color = full ? "bg-accent" : percent >= 70 ? "bg-accent" : "bg-success";
  return (
    <div className="space-y-1.5">
      <p className={`text-base font-semibold ${full ? "text-accent" : "text-success"}`}>{loadLabel(percent)}</p>
      <div className="h-2 overflow-hidden rounded-full bg-surface-2" role="meter" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}
        aria-valuetext={loadLabel(percent)} aria-label="ความจุ">
        <div className={`h-full ${color}`} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export function DropPointCard({ p, active, onHover, now }: { p: DropPoint; active?: boolean; onHover?: () => void; now?: Date }) {
  const tel = p.phone?.replace(/[^\d+]/g, "");
  const status = openingStatus(p.opening_hours, p.open_now, now);
  return (
    <article
      onMouseEnter={onHover}
      className={`space-y-3 rounded-[16px] border-[1.5px] bg-surface p-4 transition sm:p-5 ${active ? "border-brand ring-4 ring-brand/15" : "border-line"}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-bold leading-snug text-brand-strong">
            <Link href={`/drop-points/${p.slug}`} className="hover:text-brand">{p.name}</Link>
          </h3>
          <p className="text-base text-muted">{p.district}, {p.province}</p>
        </div>
        {p.distance_km !== undefined && (
          <span className="shrink-0 text-base text-muted tabular-nums">{p.distance_km < 1 ? `${Math.round(p.distance_km * 1000)} ม.` : `${p.distance_km.toFixed(1)} km`}</span>
        )}
      </div>
      <div className="space-y-1">
        <p className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-base font-semibold ${status.open ? "bg-success-soft text-success" : "bg-surface-2 text-ink"}`}>
          <Clock size={16} className="shrink-0" aria-hidden />{status.label}
        </p>
        <ul className="pt-1 text-base text-muted">
          {summarizeHours(p.opening_hours).map((line) => <li key={line}>{line}</li>)}
        </ul>
      </div>
      <LoadBar percent={p.load_percent} />
      <div className="grid grid-cols-2 gap-2">
        {tel ? <a href={`tel:${tel}`} className="btn-secondary"><Phone size={20} aria-hidden /> โทร</a>
          : <Link href={`/drop-points/${p.slug}`} className="btn-secondary">รายละเอียด</Link>}
        <a href={directionsUrl(p.lat, p.lng)} target="_blank" rel="noopener" className="btn-primary"><Navigation size={20} aria-hidden /> นำทาง</a>
      </div>
    </article>
  );
}
