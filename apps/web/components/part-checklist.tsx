"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/client-api";
import { ROUTE_LABEL, type IntegrityResultData, type Observation, type PartState, type RubricPart } from "@/lib/integrity";

const OPTIONS: { value: string; label: string }[] = [
  { value: "ok-0", label: "ดี" },
  { value: "damaged-1", label: "เสียหายเล็กน้อย" },
  { value: "damaged-2", label: "เสียหายปานกลาง" },
  { value: "damaged-3", label: "เสียหายรุนแรง" },
  { value: "missing-0", label: "ไม่มี / หาย" },
  { value: "unseen-0", label: "ตรวจไม่ได้" },
];

type Scored = IntegrityResultData & { condition: string };

/** Staff confirm each part (prefilled by the AI, or all "ok" in manual mode); the server re-scores every change. */
export function PartChecklist({
  category,
  parts,
  shots,
  initial,
  needsCheck = [],
  onChange,
  onPendingChange,
}: {
  category: string;
  parts: RubricPart[];
  shots: string[];
  initial?: Observation[];
  /** Parts the AI was unsure about: listed first, highlighted, and each must be confirmed by staff. */
  needsCheck?: string[];
  onChange: (observations: Observation[], scored: Scored) => void;
  /** How many needs-check parts staff have not confirmed yet (the counter blocks saving until 0). */
  onPendingChange?: (pending: number) => void;
}) {
  const [obs, setObs] = useState<Observation[]>(() =>
    parts.map((p) => {
      const o = initial?.find((x) => x.part === p.id);
      return { part: p.id, state: o?.state ?? "ok", severity: o?.state === "damaged" ? o.severity : 0 };
    }),
  );
  const [scored, setScored] = useState<Scored | null>(null);
  const [toConfirm, setToConfirm] = useState<string[]>(() => needsCheck.filter((id) => parts.some((p) => p.id === id)));
  const confirm = (part: string) => setToConfirm((c) => c.filter((x) => x !== part));
  // Report only when the count changes; the parent may pass a new callback on every render.
  const reportRef = useRef(onPendingChange);
  useEffect(() => { reportRef.current = onPendingChange; });
  useEffect(() => { reportRef.current?.(toConfirm.length); }, [toConfirm.length]);
  const ordered = [...parts.filter((p) => needsCheck.includes(p.id)), ...parts.filter((p) => !needsCheck.includes(p.id))];
  const [error, setError] = useState<string | null>(null);

  const request = useCallback(
    (next: Observation[]) =>
      api<Scored>("/assess/score", { method: "POST", body: JSON.stringify({ category, shots, hazards: [], observations: next }) }),
    [category, shots],
  );

  function rescore(next: Observation[]) {
    setError(null);
    request(next)
      .then((s) => { setScored(s); onChange(next, s); })
      .catch((e) => setError(e instanceof ApiError ? e.message : "คิดคะแนนไม่สำเร็จ"));
  }

  // Score once on open so the counter shows the confirmed starting point.
  useEffect(() => {
    let off = false;
    request(obs)
      .then((s) => { if (!off) { setScored(s); onChange(obs, s); } })
      .catch((e) => { if (!off) setError(e instanceof ApiError ? e.message : "คิดคะแนนไม่สำเร็จ"); });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on open / category change
  }, [category]);

  function set(part: string, value: string) {
    const [state, sev] = value.split("-");
    const next = obs.map((o) => (o.part === part ? { part, state: state as PartState, severity: Number(sev) } : o));
    setObs(next);
    confirm(part);
    rescore(next);
  }

  return (
    <div className="space-y-3 rounded-[12px] border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-base font-semibold">ตรวจชิ้นส่วน</p>
        {scored && (
          <p className="flex items-center gap-2 text-sm">
            <span className="font-bold tabular-nums">{scored.integrity_score}</span>
            <span className="text-muted">เกรด {scored.grade}</span>
            <span className={ROUTE_LABEL[scored.route].tone}>{ROUTE_LABEL[scored.route].label}</span>
          </p>
        )}
      </div>
      {toConfirm.length > 0 && (
        <p className="rounded-[10px] bg-accent-soft p-3 text-base text-accent" role="status">
          AI ไม่แน่ใจ {toConfirm.length} ชิ้นส่วน — ดูของจริงแล้วยืนยันก่อนบันทึก
        </p>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {ordered.map((p) => {
          const o = obs.find((x) => x.part === p.id)!;
          const flagged = needsCheck.includes(p.id);
          const pending = toConfirm.includes(p.id);
          return (
            <div key={p.id} data-needs-check={flagged || undefined}
              className={`space-y-2 rounded-[10px] ${flagged ? `border-2 p-2.5 ${pending ? "border-accent bg-accent-soft/40" : "border-brand/40"}` : ""}`}>
              <label className="flex items-center justify-between gap-2 text-base">
                <span>
                  {p.label_th}
                  {flagged && <span className="block text-sm font-semibold text-accent">{pending ? "AI ไม่แน่ใจ — ตรวจซ้ำ" : "AI ไม่แน่ใจ — ยืนยันแล้ว"}</span>}
                </span>
                <select aria-label={p.label_th} className="input w-auto" value={`${o.state}-${o.severity}`}
                  onChange={(e) => set(p.id, e.target.value)}>
                  {OPTIONS.map((op) => <option key={op.value} value={op.value}>{op.label}</option>)}
                </select>
              </label>
              {pending && (
                <button type="button" className="btn-ghost w-full" aria-label={`ยืนยัน${p.label_th}`} onClick={() => confirm(p.id)}>
                  ตรวจแล้ว ใช้ค่านี้
                </button>
              )}
            </div>
          );
        })}
      </div>
      {error && <p className="text-base text-danger" role="alert">{error}</p>}
    </div>
  );
}
