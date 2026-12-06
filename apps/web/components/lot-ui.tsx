import { Check, ChevronDown, Plug, ShieldCheck, TriangleAlert } from "lucide-react";
import { STATUS, STEPS, STREAM } from "@/lib/lots";
import type { LotStatus, Stream } from "@/lib/types";
import { StatusIcon } from "./icons";

export function StatusBadge({ status, className = "" }: { status: LotStatus; className?: string }) {
  return (
    <span className={`${STATUS[status].tone} ${className}`}>
      <StatusIcon status={status} size={13} />
      {STATUS[status].label}
    </span>
  );
}

export function StreamBadge({ stream }: { stream: Stream }) {
  return stream === "hazardous" ? (
    <span className="badge-danger"><TriangleAlert size={13} aria-hidden /> สาย{STREAM.hazardous.label}</span>
  ) : (
    <span className="badge-neutral"><Plug size={13} aria-hidden /> สาย{STREAM.general.label}</span>
  );
}

/** Five-step progress: drop point → sealed → in transit → plant → recycled. */
export function StatusStepper({ status }: { status: LotStatus }) {
  const at = STEPS.indexOf(status);
  return (
    <ol className="grid grid-cols-5" aria-label={`สถานะ: ${STATUS[status].label}`}>
      {STEPS.map((s, i) => {
        const done = i <= at;
        const state = i === at ? "current" : i < at ? "done" : "todo";
        return (
          <li key={s} data-state={state} aria-current={i === at ? "step" : undefined} className="relative flex flex-col items-center gap-2 text-center">
            {i > 0 && (
              <span className={`absolute top-5 right-1/2 h-0.5 w-full -translate-y-1/2 ${i <= at ? "bg-brand" : "bg-line"}`} aria-hidden />
            )}
            <span
              className={`relative grid h-10 w-10 place-items-center rounded-full border-2 transition ${
                done ? "border-brand bg-brand text-on-brand" : "border-line bg-surface text-muted"
              } ${i === at ? "ring-4 ring-brand/20" : ""}`}
            >
              <StatusIcon status={s} size={18} />
            </span>
            <span className={`text-sm leading-tight ${done ? "font-semibold text-ink" : "text-muted"}`}>{STATUS[s].label}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** Where a lot is in plain words: 0 รับแล้ว (at the drop point), 1 คัดแยก (sealed), 2 sent on (truck/plant/done). */
export function plainStep(status: LotStatus): number {
  return status === "open" ? 0 : status === "sealed" ? 1 : 2;
}

/** Three-step public timeline: รับแล้ว → คัดแยก → ส่งรีไซเคิล (or ส่งซ่อม / ใช้ต่อ). */
export function PlainTimeline({ status, last = "ส่งรีไซเคิล" }: { status: LotStatus; last?: string }) {
  const at = plainStep(status);
  const steps = [
    { label: "รับแล้ว", hint: "จุดรับได้รับของแล้ว" },
    { label: "คัดแยก", hint: "แยกประเภทและปิดกล่อง" },
    { label: last, hint: status === "completed" ? "ถึงปลายทางและจัดการเสร็จแล้ว" : "ส่งไปปลายทาง" },
  ];
  return (
    <ol aria-label="ของไปถึงไหนแล้ว" className="space-y-0">
      {steps.map((s, i) => {
        const state = i === at ? "current" : i < at ? "done" : "todo";
        return (
          <li key={s.label} data-state={state} aria-current={i === at ? "step" : undefined} className="relative flex gap-4 pb-6 last:pb-0">
            {i < steps.length - 1 && <span className={`absolute top-12 bottom-0 left-[23px] w-1 rounded-full ${i < at ? "bg-success" : "bg-line"}`} aria-hidden />}
            <span data-mark className={`relative grid h-12 w-12 shrink-0 place-items-center rounded-full border-4 text-lg font-bold ${
              state === "done" ? "border-success bg-success text-surface"
                : state === "current" ? "border-brand bg-surface text-brand ring-4 ring-brand/20"
                : "border-line bg-surface text-muted"}`} aria-hidden>
              {state === "done" ? <Check size={24} /> : i + 1}
            </span>
            <span className="pt-1.5">
              <span data-label className={`block text-xl ${state === "todo" ? "text-muted" : "font-bold text-brand-strong"}`}>{s.label}</span>
              <span className="block text-base text-muted">{state === "current" ? `ตอนนี้: ${s.hint}` : s.hint}</span>
              <span className="sr-only">{state === "done" ? "(เสร็จแล้ว)" : state === "current" ? "(ขั้นปัจจุบัน)" : "(ยังไม่ถึง)"}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Hashes, weights and plant data for auditors — folded away so ordinary visitors see the plain timeline. */
export function AuditorDetails({ children }: { children: React.ReactNode }) {
  return (
    <details className="group card overflow-hidden">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-5 text-base font-semibold">
        <span className="flex items-center gap-2"><ShieldCheck size={20} className="text-brand" aria-hidden /> สำหรับผู้ตรวจสอบ</span>
        <span className="flex items-center gap-1 text-sm font-normal text-muted">น้ำหนัก ลำดับข้อมูล โรงงาน <ChevronDown size={20} className="transition group-open:rotate-180" aria-hidden /></span>
      </summary>
      <div className="border-t border-line">{children}</div>
    </details>
  );
}
