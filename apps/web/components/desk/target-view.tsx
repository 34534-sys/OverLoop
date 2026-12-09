"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import { targetTitle } from "@/lib/desk";
import { useT } from "@/lib/i18n/client";
import type { TargetDetail } from "@/lib/types";
import { DocCheckPanel } from "../doc-check-panel";
import { ScoreRing } from "./score-ring";
import { Evidence, Reasons } from "./evidence";

/** One target: why it is on the list, every piece of evidence, its cases. */
export function TargetView({ targetKey }: { targetKey: string }) {
  const router = useRouter();
  const tr = useT();
  const [t, setT] = useState<TargetDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<TargetDetail>(`/radar/targets/${encodeURIComponent(targetKey)}`).then(setT, (e: Error) => setError(e.message));
  }, [targetKey]);

  const open = async () => {
    try {
      const c = await api<{ code: string }>("/radar/cases", { method: "POST", body: JSON.stringify({ target_key: targetKey, note: "" }) });
      router.push(`/desk/cases/${c.code}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : tr("desk.openFailed"));
    }
  };

  if (error) return <p role="alert" className="rounded-[12px] bg-danger-soft p-4 text-base text-danger">{error}</p>;
  if (!t) return <div className="h-96 animate-pulse rounded-[20px] bg-surface-2" />;
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center gap-4">
        <ScoreRing score={t.score} size={72} />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold">{targetTitle(t, tr)}</h1>
          <p className="text-base text-muted">{tr("desk.targetLine", { province: t.province })}</p>
        </div>
        {t.active_case ? <Link href={`/desk/cases/${t.active_case}`} className="btn-primary">{tr("desk.goToCase", { code: t.active_case })}</Link>
          : <button type="button" onClick={open} className="btn-signal">{tr("desk.openCase")}</button>}
      </header>
      {t.facility && (
        <dl className="grid grid-cols-[140px_1fr] gap-x-3 gap-y-1 rounded-[14px] border border-line p-4 text-base">
          <dt className="text-muted">{tr("desk.regNo")}</dt><dd className="mono-code">{t.facility.reg_no}</dd>
          <dt className="text-muted">{tr("desk.type")}</dt><dd>{tr("desk.typeValue", { code: t.facility.type_code })}</dd>
          <dt className="text-muted">{tr("desk.acceptsHazardous")}</dt><dd className={t.facility.accepts_hazardous ? "" : "font-semibold text-signal"}>{t.facility.accepts_hazardous ? tr("desk.acceptsYes") : tr("desk.acceptsNo")}</dd>
          <dt className="text-muted">{tr("desk.location")}</dt><dd>{tr("desk.locationApprox")}</dd>
        </dl>
      )}
      <Reasons reasons={t.reasons} />
      <Evidence signals={t.signals} />
      <DocCheckPanel />
      {t.cases.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-lg font-bold">{tr("desk.targetCases")}</h2>
          <ul className="space-y-1">{t.cases.map((c) => <li key={c.code}><Link href={`/desk/cases/${c.code}`} className="font-semibold text-brand underline-offset-4 hover:underline">{c.code}</Link> · {tr(`desk.caseStatus.${c.status}`)}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
