"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { api } from "@/lib/client-api";
import { CASE_LABEL, targetHref, targetTitle } from "@/lib/desk";
import type { CaseDetail } from "@/lib/types";
import { PrintButton } from "../print-button";
import { CaseActions } from "./case-actions";
import { Evidence, Reasons, ShadowScoreBox } from "./evidence";
import { TrainingReview } from "./training-review";

const when = (iso: string) => new Date(iso).toLocaleString("th-TH", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** A case: reasons, evidence, the next step, and a tamper-evident history. Prints as the A4 evidence sheet. */
export function CaseView({ code, canReview = false }: { code: string; canReview?: boolean }) {
  const [c, setC] = useState<CaseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api<CaseDetail>(`/radar/cases/${code}`).then(setC, (e: Error) => setError(e.message)), [code]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <p role="alert" className="rounded-[12px] bg-danger-soft p-4 text-base text-danger">{error}</p>;
  if (!c) return <div className="h-96 animate-pulse rounded-[20px] bg-surface-2" />;
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="mono-code text-base text-accent">{c.code}</p>
          <h1 className="text-2xl font-bold">{c.target ? targetTitle(c.target) : c.target_key}</h1>
          <p className="text-base text-muted">จ.{c.province} · <span className="font-semibold text-ink">{CASE_LABEL[c.status]}</span> · คะแนนตอนเปิดเคส {c.score_at_open}</p>
        </div>
        <PrintButton label="พิมพ์หลักฐาน A4" />
      </header>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-5">
          {c.target && <Reasons reasons={c.target.reasons} />}
          {/* hidden after inspection so the training review is not anchored on the model */}
          {!c.inspected_at && <ShadowScoreBox score={c.shadow_score} />}
          {c.target && <Evidence signals={c.target.signals} />}
          {c.target && <Link href={targetHref(c.target_key)} className="text-base font-semibold text-brand underline-offset-4 hover:underline print:hidden">ดูข้อมูลจุดนี้ทั้งหมด</Link>}
        </div>
        <div className="space-y-5">
          {canReview && c.inspected_at && <TrainingReview code={c.code} />}
          <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4 print:hidden">
            <h2 className="text-lg font-bold">บันทึกผลตรวจ</h2>
            <CaseActions code={c.code} status={c.status} onChange={() => void load()} />
          </section>
          <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4">
            <h2 className="text-lg font-bold">ประวัติเคส</h2>
            {c.chain_valid
              ? <p className="flex gap-2 rounded-[12px] bg-success-soft p-3 text-sm font-semibold text-success"><ShieldCheck size={18} aria-hidden />ตรวจสอบแล้ว: ประวัติไม่ถูกแก้ไขย้อนหลัง</p>
              : <p className="flex gap-2 rounded-[12px] bg-danger-soft p-3 text-sm font-semibold text-danger"><ShieldAlert size={18} aria-hidden />ประวัติไม่ตรงกับลายนิ้วมือข้อมูล อาจถูกแก้ไข แจ้งผู้ดูแลระบบ</p>}
            <ol className="space-y-2">
              {c.events.map((e) => (
                <li key={e.seq} className="text-base">
                  <div className="flex justify-between gap-3"><strong>{CASE_LABEL[e.status]}</strong><span className="text-sm text-muted">{when(e.created_at)}</span></div>
                  <p className="text-sm text-muted">{e.actor_name || "เจ้าหน้าที่"}{e.note ? ` · ${e.note}` : ""}</p>
                  <p className="mono-code text-xs text-muted">#{e.seq} {e.hash.slice(0, 8)}…{e.hash.slice(-4)}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}
