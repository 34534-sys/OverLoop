import Link from "next/link";
import { getReportStatus } from "@/lib/server-api";
import { formatDay } from "@/lib/format";
import type { TKey } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { outcomeText } from "@/lib/case-words";
import { UpdateCard } from "./update-card";

const STEPS = ["received", "reviewing", "inspecting", "closed"] as const;
const KINDS = ["burning", "dumping", "truck", "smell"];

/**
 * Public follow-up for one reference code: how far the case got (by day), the outcome in neutral
 * words, and officers' messages. No place, story, photos, officer names or factory names.
 */
export async function ReportStatus({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const [r, { t, locale }] = await Promise.all([getReportStatus(code), getI18n()]);
  if (r === undefined) {
    return <div className="card space-y-2 p-6 text-center" role="status"><p className="text-lg font-semibold">{t("status.down")}</p><p className="text-base text-muted">{t("common.tryLater")}</p></div>;
  }
  if (r === null) {
    return <div className="card space-y-3 p-6 text-center" role="status"><p className="text-lg font-semibold">{t("status.notFound", { code: decodeURIComponent(code) })}</p><p className="text-base text-muted">{t("status.notFoundText")}</p><Link href="/" className="btn-ghost">{t("common.backHome")}</Link></div>;
  }
  const at = STEPS.indexOf(r.status);
  const day = formatDay(r.created_on, locale);
  const reachedOn = (s: (typeof STEPS)[number]) => r.progress?.find((p) => p.stage === s)?.on;
  const outcome = outcomeText(t, locale, r.outcome, r.findings);
  const updates = r.updates ?? [];
  // The API's kind_label is Thai; known kinds use the dictionary so English reads naturally.
  const kind = KINDS.includes(r.kind) ? t(`reportFlow.kinds.${r.kind}` as TKey) : r.kind_label;
  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <p className="text-sm font-semibold text-signal">{t("status.kicker")}</p>
        <h1 className="mono-code text-[28px] text-brand-strong">{r.code}</h1>
        <p className="text-base text-muted">{t("status.line", { kind, province: r.province, day })}</p>
      </header>
      <ol className="space-y-0" aria-label={t("status.progress")}>
        {STEPS.map((s, i) => (
          <li key={s} className="flex gap-3" aria-current={i === at ? "step" : undefined}>
            <span className="flex flex-col items-center">
              <span className={`h-7 w-7 rounded-full ${i < at ? "bg-success" : i === at ? "border-4 border-signal-soft bg-signal" : "border-[3px] border-line"}`} aria-hidden />
              {i < STEPS.length - 1 && <span className={`w-[3px] flex-1 ${i < at ? "bg-success" : "bg-line"}`} style={{ minHeight: 28 }} aria-hidden />}
            </span>
            <span className="pb-4">
              <strong className={`block ${i <= at ? "text-brand-strong" : "text-muted"}`}>{t(`status.${s}`)}</strong>
              <span className="block text-sm text-muted">{t(`status.${s}Text`)}</span>
              {i <= at && reachedOn(s) && <span className="block text-sm font-semibold text-muted">{t("status.stepOn", { day: formatDay(reachedOn(s)!, locale) })}</span>}
            </span>
          </li>
        ))}
      </ol>
      {outcome && (
        <section className="space-y-1 rounded-[14px] border border-line bg-surface p-4" aria-labelledby="status-outcome">
          <h2 id="status-outcome" className="text-sm font-semibold text-muted">{t("status.outcomeTitle")}</h2>
          <p className="text-base font-semibold text-brand-strong">{outcome}</p>
        </section>
      )}
      {updates.length > 0 && (
        <section className="space-y-2" aria-labelledby="status-updates">
          <h2 id="status-updates" className="text-lg font-bold">{t("status.updatesTitle")}</h2>
          <ul className="space-y-2">
            {updates.map((u, i) => <UpdateCard key={i} update={u} t={t} locale={locale} />)}
          </ul>
        </section>
      )}
      <p className="rounded-[12px] bg-surface-2 p-3 text-sm text-muted">{t("status.privacy")}</p>
    </div>
  );
}

