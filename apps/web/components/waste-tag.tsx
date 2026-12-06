"use client";

import { Printer } from "lucide-react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client-api";
import { formatDate, formatKg } from "@/lib/format";
import { STREAM } from "@/lib/lots";
import type { Lot } from "@/lib/types";
import { RequireRole } from "./require-role";

export function WasteTag({ code }: { code: string }) {
  return <RequireRole roles={["staff", "admin"]}>{() => <Tag code={code} />}</RequireRole>;
}

function Tag({ code }: { code: string }) {
  const [lot, setLot] = useState<Lot | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Lot>(`/chain/lots/${encodeURIComponent(code)}`)
      .then(setLot)
      .catch((e) => setError(e instanceof ApiError ? e.message : "โหลดไม่สำเร็จ"));
  }, [code]);

  if (error) return <p className="card p-6 text-danger">{error}</p>;
  if (!lot) return <div className="h-96 animate-pulse rounded-2xl bg-surface-2" />;
  if (lot.status === "open") {
    return <p className="card p-6">ล็อตนี้ยังไม่ได้ปิด — <Link className="underline" href="/staff">กลับไปปิดล็อต</Link></p>;
  }

  const url = `${window.location.origin}/t/${lot.code}`;
  const hazardous = lot.stream === "hazardous";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 print:hidden">
        <button className="btn-primary" onClick={() => window.print()}><Printer size={18} aria-hidden /> พิมพ์ Waste Tag</button>
        <Link href="/staff" className="btn-ghost">กลับเคาน์เตอร์</Link>
      </div>
      {/* A6 label: 105 × 148 mm */}
      <article className="print-wastetag mx-auto w-[105mm] min-h-[148mm] space-y-3 rounded-xl border-2 border-black bg-white p-[6mm] text-black print:rounded-none print:border-0">
        <div className="flex items-center justify-between border-b-2 border-black pb-2">
          <p className="text-[13pt] font-bold">Over-Loop · WASTE TAG</p>
          <p className="text-[9pt]">ขยะอิเล็กทรอนิกส์</p>
        </div>
        {hazardous && (
          <p className="rounded border-2 border-black bg-[#ffd400] px-2 py-1 text-center text-[11pt] font-bold">
            ⚠ ของเสียอันตราย — ห้ามบีบ อัด เจาะ หรือเปียกน้ำ
          </p>
        )}
        <div className="flex justify-center py-1">
          <QRCodeSVG value={url} size={220} level="Q" marginSize={0} />
        </div>
        <p className="text-center font-mono text-[22pt] font-bold tracking-[0.15em]">{lot.code}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[10pt]">
          <dt className="font-semibold">สาย</dt><dd>{STREAM[lot.stream].label}</dd>
          <dt className="font-semibold">จุดรับ</dt><dd>{lot.drop_point.name}</dd>
          <dt className="font-semibold">น้ำหนัก</dt><dd>{lot.sealed_kg != null ? formatKg(lot.sealed_kg) : "–"} ({lot.items_count} ชิ้น)</dd>
          <dt className="font-semibold">ปิดล็อต</dt><dd>{lot.sealed_at ? formatDate(lot.sealed_at) : "–"}</dd>
          <dt className="font-semibold">ประเภท</dt><dd>{lot.categories.map((c) => `${c.name} ${c.qty}`).join(", ")}</dd>
        </dl>
        <p className="border-t border-black pt-2 text-center text-[8pt]">สแกนเพื่อบันทึกการรับ-ส่ง หรือดูเส้นทาง · {url.replace(/^https?:\/\//, "")}</p>
      </article>
    </div>
  );
}
