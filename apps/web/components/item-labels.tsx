"use client";

import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { api, ApiError } from "@/lib/client-api";
import { CONDITION_LABEL } from "@/lib/format";
import { formatItemCode } from "@/lib/lots";
import type { ItemTagLabel } from "@/lib/types";
import { RequireRole } from "./require-role";

export function ItemLabels({ intakeId }: { intakeId: string }) {
  return <RequireRole roles={["staff", "admin"]}>{() => <Labels intakeId={intakeId} />}</RequireRole>;
}

/** 50 × 30 mm thermal labels, one per page: QR on the left, code and facts on the right. */
function Labels({ intakeId }: { intakeId: string }) {
  const [tags, setTags] = useState<ItemTagLabel[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ tags: ItemTagLabel[] }>(`/staff/intakes/${encodeURIComponent(intakeId)}/tags`)
      .then((r) => setTags(r.tags))
      .catch((e) => setError(e instanceof ApiError ? e.message : "โหลดป้ายไม่สำเร็จ"));
  }, [intakeId]);

  if (error) return <p className="card p-6 text-danger">{error}</p>;
  if (!tags) return <div className="h-64 animate-pulse rounded-[20px] bg-surface-2" />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <button className="btn-primary" onClick={() => window.print()}><Printer size={18} aria-hidden /> พิมพ์ป้าย {tags.length} ใบ</button>
        <Link href="/staff" className="btn-ghost"><ArrowLeft size={18} aria-hidden /> กลับเคาน์เตอร์</Link>
        <p className="w-full text-sm text-muted">ตั้งเครื่องพิมพ์สติกเกอร์เป็นขนาด 50 × 30 มม. ไม่มีขอบ แล้วติดป้ายบนตัวเครื่องหรือถุงแต่ละใบ</p>
      </div>
      <ItemLabelSheet tags={tags} origin={window.location.origin} />
    </div>
  );
}

/** The printable sheet: one 50 × 30 mm label per tag, QR → public item page. */
export function ItemLabelSheet({ tags, origin }: { tags: ItemTagLabel[]; origin: string }) {
  return (
    <div className="flex flex-wrap gap-3 print:block">
      {tags.map((t) => {
        const url = `${origin}/i/${t.code}`;
        return (
          <article key={t.code}
            className="print-itemlabel flex h-[30mm] w-[50mm] items-center gap-[2mm] overflow-hidden rounded-md border border-line bg-white p-[2mm] text-black print:rounded-none print:border-0">
            <QRCodeSVG value={url} size={88} level="M" marginSize={0} aria-label={`QR ${url}`} role="img" className="h-[24mm] w-[24mm] shrink-0" />
            <div className="min-w-0 space-y-[0.6mm] leading-tight">
              <p className="whitespace-nowrap font-mono text-[7.5pt] font-bold tracking-tighter">{formatItemCode(t.code)}</p>
              <p className="truncate text-[7pt] font-semibold">{t.description}</p>
              <p className="truncate text-[6.5pt]">{t.kind_label ?? CONDITION_LABEL[t.condition].label}</p>
              <p className="text-[6pt]">{new Date(t.received_at).toLocaleDateString("th-TH", { dateStyle: "short" })}</p>
              <p className="truncate text-[6pt]">{t.drop_point_name}</p>
              <p className="text-[5.5pt] font-semibold">Over-Loop</p>
            </div>
          </article>
        );
      })}
    </div>
  );
}
