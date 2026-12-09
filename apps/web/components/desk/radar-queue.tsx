"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Radar } from "lucide-react";
import { api } from "@/lib/client-api";
import { targetHref, targetTitle } from "@/lib/desk";
import { useT } from "@/lib/i18n/client";
import type { TKey } from "@/lib/i18n";
import type { Target } from "@/lib/types";
import { ScoreRing } from "./score-ring";
import { TargetMapLazy } from "./target-map-lazy";

type Filter = "all" | "facility" | "area" | "case";
const FILTERS: [Filter, TKey][] = [["all", "desk.filterAll"], ["facility", "desk.filterFacility"], ["area", "desk.filterArea"], ["case", "desk.filterCase"]];

/** "ควรตรวจก่อน": the officer's province, ranked, with the reasons behind each score. */
export function RadarQueue() {
  const router = useRouter();
  const tr = useT();
  const [data, setData] = useState<{ province: string; targets: Target[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    api<{ province: string; targets: Target[] }>("/radar/targets").then(setData, (e: Error) => setError(e.message));
  }, []);

  const open = async (key: string) => {
    setOpening(key);
    try {
      const c = await api<{ code: string }>("/radar/cases", { method: "POST", body: JSON.stringify({ target_key: key, note: "" }) });
      router.push(`/desk/cases/${c.code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("desk.openFailed"));
      setOpening(null);
    }
  };

  if (error) return <p role="alert" className="rounded-[12px] bg-danger-soft p-4 text-base text-danger">{error}</p>;
  if (!data) return <div className="h-96 animate-pulse rounded-[20px] bg-surface-2" />;

  const shown = data.targets.filter((t) =>
    filter === "all" || (filter === "facility" && t.facility) || (filter === "area" && !t.facility) || (filter === "case" && t.active_case));

  const kpis: [string, number][] = [
    [tr("desk.kpiTargets"), data.targets.length],
    [tr("desk.kpiHigh"), data.targets.filter((t) => t.score >= 70).length],
    [tr("desk.kpiCases"), data.targets.filter((t) => t.active_case).length],
  ];

  return (
    <div className="space-y-4">
      <ul aria-label={tr("desk.overview")} className="flex flex-wrap gap-2.5">
        {kpis.map(([label, n]) => (
          <li key={label} className="flex min-w-32 flex-col-reverse rounded-[12px] border border-line bg-surface px-3.5 py-1.5">
            <span className="text-sm text-muted">{label}</span>
            <b className="text-xl leading-tight tabular-nums text-ink">{n}</b>
          </li>
        ))}
      </ul>
      <p className="text-base text-muted">{tr("desk.scopeLine", { place: data.province ? tr("common.province", { name: data.province }) : tr("desk.allProvinces") })}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={tr("desk.filter")}>
        {FILTERS.map(([id, label]) => (
          <button key={id} type="button" onClick={() => setFilter(id)} aria-pressed={filter === id}
            className={`min-h-11 rounded-[10px] border px-3 text-base font-semibold ${filter === id ? "border-ink bg-ink text-bg" : "border-line text-muted"}`}>{tr(label)}</button>
        ))}
      </div>
      {data.targets.length === 0 ? (
        <div className="card space-y-2 p-8 text-center" role="status">
          <span className="icon-tile mx-auto h-14 w-14"><Radar size={28} aria-hidden /></span>
          <p className="text-lg font-semibold">{tr("desk.empty")}</p>
          <p className="text-base text-muted">{tr("desk.emptyText")}</p>
        </div>
      ) : (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
          <div className="space-y-3">
            {shown.map((t) => (
              <article key={t.key} className="grid grid-cols-[56px_1fr] gap-4 rounded-[14px] border border-line bg-surface p-4 transition-colors focus-within:border-signal hover:border-signal/70 sm:grid-cols-[56px_1fr_auto]">
                <ScoreRing score={t.score} />
                <div className="min-w-0">
                  <h3 className="text-base font-bold leading-snug"><Link href={targetHref(t.key)} className="hover:underline">{targetTitle(t, tr)}</Link></h3>
                  <p className="text-sm text-muted">{t.facility ? (t.facility.accepts_hazardous ? tr("desk.licenceYes") : tr("desk.licenceNo")) : tr("desk.noFacilityNear")} · {tr("desk.evidenceCount", { n: t.signal_count })}</p>
                  <ul className="mt-2 flex flex-wrap gap-1.5">
                    {t.reasons.slice(0, 3).map((r) => (
                      <li key={r.kind} className={`rounded-[8px] px-2 py-0.5 text-sm ${r.kind === "hotspot" || r.kind === "doc_mismatch" ? "bg-signal-soft text-signal-strong" : "bg-surface-2 text-ink"}`}>{r.text}</li>
                    ))}
                  </ul>
                </div>
                <div className="col-span-2 flex items-center gap-2 sm:col-span-1 sm:flex-col sm:items-end">
                  {t.active_case ? (
                    <Link href={`/desk/cases/${t.active_case}`} className="btn-ghost">{tr("desk.case")} <span className="font-mono text-accent">{t.active_case}</span></Link>
                  ) : (
                    <button type="button" disabled={opening === t.key} onClick={() => open(t.key)} className="btn-signal">{tr("desk.openCase")}</button>
                  )}
                </div>
              </article>
            ))}
          </div>
          <div className="h-[520px] overflow-hidden rounded-[20px] border border-line xl:sticky xl:top-20"><TargetMapLazy targets={shown} /></div>
        </div>
      )}
    </div>
  );
}
