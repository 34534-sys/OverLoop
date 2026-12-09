"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { apiBase } from "@/lib/api-base";
import { api, getToken } from "@/lib/client-api";
import { parsePayload } from "@/lib/case-words";
import { targetHref, targetTitle } from "@/lib/desk";
import { intlLocale, type Locale, type T, type TKey } from "@/lib/i18n";
import { useI18n, useT } from "@/lib/i18n/client";
import { FINDINGS, type CaseDetail, type CaseEvent, type FieldPayload, type ReplyPayload } from "@/lib/types";
import { AssignPicker } from "./assign-picker";
import { FieldForm } from "./field-form";
import { ReplyForm } from "./reply-form";
import { PrintButton } from "../print-button";
import { DocCheckPanel } from "../doc-check-panel";
import { CaseActions } from "./case-actions";
import { Evidence, Reasons, ShadowScoreBox } from "./evidence";
import { TrainingReview } from "./training-review";

const KINDS = ["burning", "dumping", "truck", "smell"];
const API = apiBase(process.env.NEXT_PUBLIC_API_URL);
const when = (iso: string, locale: Locale) => new Date(iso).toLocaleString(intlLocale(locale), { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** A case: reasons, evidence, the next step, and a tamper-evident history. Prints as the A4 evidence sheet. */
export function CaseView({ code, canReview = false }: { code: string; canReview?: boolean }) {
  const { t, locale } = useI18n();
  const [c, setC] = useState<CaseDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api<CaseDetail>(`/radar/cases/${code}`).then(setC, (e: Error) => setError(e.message)), [code]);
  useEffect(() => { void load(); }, [load]);

  if (error) return <p role="alert" className="rounded-[12px] bg-danger-soft p-4 text-base text-danger">{error}</p>;
  if (!c) return <div className="h-96 animate-pulse rounded-[20px] bg-surface-2" />;
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <p className="mono-code text-base text-accent">{c.code}</p>
          <h1 className="text-2xl font-bold">{c.target ? targetTitle(c.target, t) : c.target_key}</h1>
          <p className="text-base text-muted">{t("desk.caseLine", { province: c.province, status: t(`desk.caseStatus.${c.status}`), score: c.score_at_open })}</p>
          <p className="text-base font-semibold">{c.assigned_to ? t("desk.assignedTo", { name: c.assignee_name || t("desk.officer") }) : t("desk.unassigned")}</p>
        </div>
        <PrintButton label={t("desk.printEvidence")} />
      </header>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-5">
          {c.target && <Reasons reasons={c.target.reasons} />}
          {/* hidden after inspection so the training review is not anchored on the model */}
          {!c.inspected_at && <ShadowScoreBox score={c.shadow_score} />}
          {c.target && <Evidence signals={c.target.signals} />}
          <section className="space-y-2 rounded-[16px] border border-line bg-surface p-4 print:break-inside-avoid">
            <h2 className="text-lg font-bold">{t("desk.linkedReports")}</h2>
            {(c.reports ?? []).length === 0 ? <p className="text-base text-muted">{t("desk.noLinkedReports")}</p> : (
              <ul className="space-y-2">
                {(c.reports ?? []).map((r) => (
                  <li key={r.code} className="text-base">
                    <p><span className="mono-code font-semibold">{r.code}</span> · {KINDS.includes(r.kind) ? t(`reportFlow.kinds.${r.kind}` as TKey) : r.kind} · {when(r.created_at, locale)}</p>
                    {r.photo_hashes.length === 0 ? <p className="text-sm text-muted">{t("desk.noPhotos")}</p> : (
                      <ul className="text-sm text-muted">
                        {r.photo_hashes.map((h, i) => <li key={i} className="mono-code break-all">{t("desk.photoHash", { n: i + 1, hash: h })}</li>)}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
          {c.target && <Link href={targetHref(c.target_key)} className="text-base font-semibold text-brand underline-offset-4 hover:underline print:hidden">{t("desk.seeTarget")}</Link>}
        </div>
        <div className="order-first space-y-5 lg:order-none">
          {canReview && c.inspected_at && <TrainingReview code={c.code} />}
          <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4 print:hidden">
            <h2 className="text-lg font-bold">{t("desk.assignee")}</h2>
            <AssignPicker c={c} onChange={() => void load()} />
          </section>
          <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4 print:hidden">
            <h2 className="text-lg font-bold">{t("desk.field.title")}</h2>
            <FieldForm c={c} onSaved={() => void load()} />
          </section>
          <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4 print:hidden">
            <h2 className="text-lg font-bold">{t("desk.reply.title")}</h2>
            <ReplyForm c={c} onSent={() => void load()} />
          </section>
          <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4 print:hidden">
            <h2 className="text-lg font-bold">{t("desk.recordResult")}</h2>
            <CaseActions code={c.code} status={c.status} onChange={() => void load()} />
          </section>
          <DocCheckPanel />
          <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4">
            <h2 className="text-lg font-bold">{t("desk.history")}</h2>
            {c.chain_valid
              ? <p className="flex gap-2 rounded-[12px] bg-success-soft p-3 text-sm font-semibold text-success"><ShieldCheck size={18} aria-hidden />{t("desk.chainOk")}</p>
              : <p className="flex gap-2 rounded-[12px] bg-danger-soft p-3 text-sm font-semibold text-danger"><ShieldAlert size={18} aria-hidden />{t("desk.chainBroken")}</p>}
            <ol className="space-y-2">
              {c.events.map((e) => (
                <li key={e.seq} className="space-y-1 text-base">
                  <div className="flex justify-between gap-3"><strong>{eventTitle(e, t)}</strong><span className="text-sm text-muted">{when(e.created_at, locale)}</span></div>
                  <p className="text-sm text-muted">{e.actor_name || t("desk.officer")}{e.note ? ` · ${e.note}` : ""}</p>
                  <EventDetail code={c.code} e={e} />
                  <p className="mono-code text-xs text-muted">#{e.seq} {e.hash.slice(0, 8)}…{e.hash.slice(-4)}</p>
                </li>
              ))}
            </ol>
            {c.events.length > 0 && <p className="text-xs text-muted">{t("desk.lastHash")}: <span className="mono-code break-all">{c.events[c.events.length - 1].hash}</span></p>}
            <p className="hidden text-xs text-muted print:block">{t("desk.printedAt", { date: when(new Date().toISOString(), locale) })}</p>
          </section>
        </div>
      </div>
    </div>
  );
}

function eventTitle(e: CaseEvent, t: T): string {
  switch (e.kind) {
    case "assign":
      return parsePayload<{ assigned_to: string | null }>(e.payload)?.assigned_to
        ? t("desk.event.assign", { name: e.assignee_name || t("desk.officer") })
        : t("desk.event.unassign");
    case "field": {
      const p = parsePayload<FieldPayload>(e.payload);
      return t("desk.event.field", { result: p ? t(`desk.field.results.${p.result}`) : "" });
    }
    case "reply":
      return t("desk.event.reply");
    default:
      return t(`desk.caseStatus.${e.status}`);
  }
}

/** What a field record or reply holds: findings, distance, private photos with their check codes, the text. */
function EventDetail({ code, e }: { code: string; e: CaseEvent }) {
  const t = useT();
  if (e.kind === "reply") {
    const p = parsePayload<ReplyPayload>(e.payload);
    return p ? <p className="rounded-[10px] bg-surface-2 p-2 text-sm">“{p.text}”</p> : null;
  }
  if (e.kind !== "field") return null;
  const p = parsePayload<FieldPayload>(e.payload);
  if (!p) return null;
  const found = FINDINGS.filter((f) => p.findings?.includes(f)).map((f) => t(`desk.field.finding.${f}`));
  return (
    <div className="space-y-1 text-sm text-muted">
      {found.length > 0 && <p>{found.join(" · ")}</p>}
      <p>{p.distance_m !== null && p.distance_m !== undefined ? `${t("desk.field.distance", { m: p.distance_m.toLocaleString() })}${p.accuracy_m ? ` · ${t("desk.field.accuracy", { m: p.accuracy_m })}` : ""}` : t("desk.field.noGps")}</p>
      <div className="flex flex-wrap gap-2 print:hidden">{p.photos.map((_, i) => <FieldPhoto key={i} code={code} seq={e.seq} n={i + 1} />)}</div>
      <ul>{p.photos.map((h, i) => <li key={i} className="mono-code break-all text-xs">{t("desk.field.photoHash", { n: i + 1, hash: h })}</li>)}</ul>
    </div>
  );
}

/** A private site photo: fetched with the officer's token, never a public URL. */
function FieldPhoto({ code, seq, n }: { code: string; seq: number; n: number }) {
  const t = useT();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let revoke: string | null = null;
    (async () => {
      const token = await getToken();
      const res = await fetch(`${API}/api/v1/radar/cases/${code}/photos/${seq}/${n}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) return;
      revoke = URL.createObjectURL(await res.blob());
      setUrl(revoke);
    })().catch(() => {});
    return () => { if (revoke) URL.revokeObjectURL(revoke); };
  }, [code, seq, n]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={t("desk.field.photoAlt", { n })} className="h-20 w-24 rounded-[10px] object-cover" /></a> : <span className="block h-20 w-24 animate-pulse rounded-[10px] bg-surface-2" />;
}
