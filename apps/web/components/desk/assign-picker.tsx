"use client";

import { useEffect, useState } from "react";
import { UserRound } from "lucide-react";
import { api } from "@/lib/client-api";
import { useT } from "@/lib/i18n/client";
import { errorText } from "@/lib/i18n/errors";
import type { T } from "@/lib/i18n";
import type { Officer, RadarCase } from "@/lib/types";

const NONE = "";

export function officerName(o: Officer, t: T): string {
  return o.display_name || t("desk.unnamedOfficer", { id: o.id.slice(0, 4) });
}

/** Who works on a case: a picker of the officers in the case's province. Each change is a case event. */
export function AssignPicker({ c, onChange }: { c: RadarCase; onChange: (c: RadarCase) => void }) {
  const t = useT();
  const [officers, setOfficers] = useState<Officer[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    api<{ officers: Officer[] }>(`/radar/officers?province=${encodeURIComponent(c.province)}`)
      .then((r) => setOfficers(r.officers), () => setOfficers([]));
  }, [c.province]);

  const current = c.assigned_to ?? NONE;
  // An admin (or an officer moved elsewhere) can hold a case without being in the province list.
  const options = officers ?? [];
  const extra = current && !options.some((o) => o.id === current) ? [{ id: current, display_name: c.assignee_name ?? "" }] : [];

  const assign = async (id: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const next = await api<RadarCase>(`/radar/cases/${c.code}/assign`, { method: "POST", body: JSON.stringify({ user_id: id || null }) });
      setMsg({ ok: true, text: t("desk.assignSaved") });
      onChange(next);
    } catch (e) {
      setMsg({ ok: false, text: errorText(e, t, "desk.assignFailed") });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <p className="flex items-center gap-2 text-base font-semibold">
        <UserRound size={20} aria-hidden />
        {current ? t("desk.assignedTo", { name: c.assignee_name || t("desk.officer") }) : t("desk.unassigned")}
      </p>
      <label htmlFor={`assign-${c.code}`} className="block text-sm font-semibold text-muted">{t("desk.assignLabel")}</label>
      <select id={`assign-${c.code}`} className="input min-h-12 w-full text-base" value={current} disabled={busy || officers === null}
        onChange={(e) => void assign(e.target.value)}>
        <option value={NONE}>{t("desk.unassigned")}</option>
        {[...extra, ...options].map((o) => <option key={o.id} value={o.id}>{officerName(o, t)}</option>)}
      </select>
      <p className="text-sm text-muted">{t("desk.assignNote")}</p>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`rounded-[12px] p-3 text-base ${msg.ok ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}>{msg.text}</p>}
    </div>
  );
}
