"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";
import { NEXT_STATUS } from "@/lib/desk";
import { useT } from "@/lib/i18n/client";
import type { CaseStatus, RadarCase } from "@/lib/types";

/** Record the next step of an inspection. Only the steps the workflow allows are offered. */
export function CaseActions({ code, status, onChange }: { code: string; status: CaseStatus; onChange: (c: RadarCase) => void }) {
  const t = useT();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Results (found / not found) are recorded in the field form, with photos; here only start and close.
  const next = NEXT_STATUS[status].filter((s) => s !== "found" && s !== "not_found");
  const viaField = status === "inspecting";
  if (next.length === 0) return <p className="rounded-[12px] bg-surface-2 p-3 text-base text-muted">{t("desk.closedNote")}</p>;

  const act = async (to: CaseStatus) => {
    setBusy(true);
    setError(null);
    try {
      const c = await api<RadarCase>(`/radar/cases/${code}/events`, { method: "POST", body: JSON.stringify({ status: to, note: note.trim() }) });
      setNote("");
      onChange(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("desk.saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className={`grid gap-2 ${next.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
        {next.map((to) => (
          <button key={to} type="button" disabled={busy} onClick={() => act(to)}
            className={to === "inspecting" ? "btn-primary btn-lg" : "btn-ghost btn-lg"}>{t(`desk.caseAction.${to}`)}</button>
        ))}
      </div>
      {viaField && <p className="text-sm text-muted">{t("desk.resultViaField")}</p>}
      <label htmlFor="case-note" className="block text-sm font-semibold text-muted">{t("desk.fieldNote")}</label>
      <textarea id="case-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3} className="input min-h-24" placeholder={t("desk.fieldNotePlaceholder")} />
      <p className="text-sm text-muted">{t("desk.notFoundNote")}</p>
      {error && <p role="alert" className="rounded-[12px] bg-danger-soft p-3 text-base text-danger">{error}</p>}
    </div>
  );
}
