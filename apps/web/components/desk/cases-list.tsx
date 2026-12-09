"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { markSeen } from "@/lib/use-new-counts";
import { api } from "@/lib/client-api";
import { intlLocale } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/client";
import type { RadarCase } from "@/lib/types";

type Filter = "mine" | "all" | "none";
const FILTERS: Filter[] = ["mine", "all", "none"];
const QUERY: Record<Filter, string> = { mine: "?assigned=me", all: "", none: "?assigned=none" };
const STORE = "overloop.casesFilter";

function savedFilter(): Filter {
  try {
    const v = localStorage.getItem(STORE);
    return FILTERS.includes(v as Filter) ? (v as Filter) : "all";
  } catch {
    return "all";
  }
}

export function CasesList() {
  const { t, locale } = useI18n();
  // Rendered only after sign-in on the client (RequireRole), so reading storage here is safe.
  const [filter, setFilter] = useState<Filter>(savedFilter);
  const [cases, setCases] = useState<RadarCase[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void markSeen("cases"); }, []); // opening the list clears its "ใหม่" badge
  useEffect(() => {
    let live = true;
    api<{ cases: RadarCase[] }>(`/radar/cases${QUERY[filter]}`).then((r) => { if (live) setCases(r.cases); }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [filter]);
  const choose = (f: Filter) => {
    if (f === filter) return;
    setCases(null);
    setError(null);
    setFilter(f);
    try { localStorage.setItem(STORE, f); } catch { /* private mode */ }
  };

  const empty = filter === "mine" ? t("desk.noCasesMine") : filter === "none" ? t("desk.noCasesNone") : t("desk.noCases");
  return (
    <div className="space-y-3">
      <div role="group" aria-label={t("desk.casesFilter.label")} className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => choose(f)}
            className={`min-h-12 rounded-full px-4 text-base font-semibold ${filter === f ? "bg-brand text-on-brand" : "border border-line bg-surface text-ink"}`}>{t(`desk.casesFilter.${f}`)}</button>
        ))}
      </div>
      {error ? <p role="alert" className="rounded-[12px] bg-danger-soft p-4 text-base text-danger">{error}</p>
        : !cases ? <div className="h-64 animate-pulse rounded-[20px] bg-surface-2" />
        : cases.length === 0 ? <p className="card p-6 text-center text-base text-muted" role="status">{empty}</p>
        : (
          <ul className="divide-y divide-line rounded-[14px] border border-line bg-surface">
            {cases.map((c) => (
              <li key={c.code}><Link href={`/desk/cases/${c.code}`} className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-surface-2">
                <span className="min-w-0">
                  <span className="mono-code font-semibold">{c.code}</span>
                  <span className="block text-sm text-muted">{t("desk.caseUpdated", { province: c.province, date: new Date(c.updated_at).toLocaleDateString(intlLocale(locale)) })}</span>
                  <span className="block text-sm text-muted">{c.assigned_to ? t("desk.assignedTo", { name: c.assignee_name || t("desk.officer") }) : t("desk.unassigned")}</span>
                </span>
                <span className={`badge shrink-0 ${c.status === "found" ? "bg-signal-soft text-signal-strong" : c.status === "inspecting" ? "bg-accent-soft text-accent" : "bg-surface-2 text-muted"}`}>{t(`desk.caseStatus.${c.status}`)}</span>
              </Link></li>
            ))}
          </ul>
        )}
    </div>
  );
}
