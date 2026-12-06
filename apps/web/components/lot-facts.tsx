import { Factory, TriangleAlert, Truck } from "lucide-react";
import { formatKg, nf } from "@/lib/format";
import { STAGE_LABEL } from "@/lib/lots";
import type { Lot } from "@/lib/types";
import { CategoryIcon } from "./icons";
import { StatusBadge, StreamBadge } from "./lot-ui";

/** Compact lot header + the weights recorded so far. Shared by /chain and /admin. */
export function LotFacts({ lot }: { lot: Lot }) {
  const weights: [string, number | null][] = [
    ["รวมรายการ", lot.items_kg],
    ["ปิดล็อต", lot.sealed_kg],
    ["รถรับ", lot.pickup_kg],
    ["โรงงานรับ", lot.received_kg],
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <p className="text-sm text-muted">{lot.drop_point.name}</p>
          <p className="mono-code text-2xl font-semibold">{lot.code}</p>
        </div>
        <div className="flex flex-wrap gap-2"><StreamBadge stream={lot.stream} /><StatusBadge status={lot.status} /></div>
      </div>
      <ul className="flex flex-wrap gap-2">
        {lot.categories.map((c) => (
          <li key={c.slug} className="badge-neutral"><CategoryIcon slug={c.slug} size={13} /> {c.name} ×{c.qty}</li>
        ))}
      </ul>
      <dl className="grid grid-cols-4 gap-2 text-center">
        {weights.map(([label, kg]) => (
          <div key={label} className="rounded-2xl bg-surface-2 p-2.5">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="text-sm font-semibold tabular-nums">{kg != null ? formatKg(kg) : "–"}</dd>
          </div>
        ))}
      </dl>
      {lot.recycler && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          <span className="inline-flex items-center gap-1.5"><Factory size={15} className="text-muted" aria-hidden /> ปลายทาง <b>{lot.recycler.name}</b></span>
          {lot.vehicle_plate && <span className="inline-flex items-center gap-1.5"><Truck size={15} className="text-muted" aria-hidden /> {lot.vehicle_plate}</span>}
        </p>
      )}
      {lot.flags?.filter((f) => f.status === "open").map((f) => (
        <p key={f.id} className="flex items-start gap-2 rounded-2xl bg-danger-soft p-3 text-sm text-danger">
          <TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
          น้ำหนัก{STAGE_LABEL[f.stage]}ต่าง {nf(f.diff_pct, 1)}% ({formatKg(f.expected_kg)} → {formatKg(f.actual_kg)}) รอผู้ดูแลตรวจสอบ
        </p>
      ))}
    </div>
  );
}
