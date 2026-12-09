"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";
import { lastFieldRecord, publicOutcome } from "@/lib/case-words";
import { useI18n } from "@/lib/i18n/client";
import { errorText } from "@/lib/i18n/errors";
import type { CaseDetail, RadarCase } from "@/lib/types";
import { UpdateCard } from "../update-card";

const MAX = 300;

/**
 * A short public update to everyone who reported this place. The officer sees exactly what reporters
 * will see (checked by the API first: no contacts, links or names) before sending.
 */
export function ReplyForm({ c, onSent }: { c: CaseDetail; onSent: (c: RadarCase) => void }) {
  const { t, locale } = useI18n();
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const n = [...text.trim()].length;

  const post = async (asPreview: boolean) => {
    if (n === 0) return setError(t("desk.reply.empty"));
    if (n > MAX) return setError(t("desk.reply.tooLong"));
    setBusy(true);
    setError(null);
    setSent(false);
    try {
      if (asPreview) {
        const r = await api<{ text: string }>(`/radar/cases/${c.code}/reply`, { method: "POST", body: JSON.stringify({ text, preview: true }) });
        setPreview(r.text);
      } else {
        const next = await api<RadarCase>(`/radar/cases/${c.code}/reply`, { method: "POST", body: JSON.stringify({ text: preview ?? text }) });
        setText("");
        setPreview(null);
        setSent(true);
        onSent(next);
      }
    } catch (e) {
      setError(errorText(e, t, "desk.reply.failed"));
    } finally {
      setBusy(false);
    }
  };

  const now = publicOutcome(c.status, lastFieldRecord(c.events));
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">{t("desk.reply.intro")}</p>
      {preview === null ? (
        <>
          <label htmlFor={`reply-${c.code}`} className="block text-base font-bold">{t("desk.reply.label")}</label>
          <textarea id={`reply-${c.code}`} value={text} onChange={(e) => { setText(e.target.value); setSent(false); }} rows={3}
            className="input min-h-24 w-full text-base" placeholder={t("desk.reply.placeholder")} aria-describedby={`reply-count-${c.code}`} />
          <p id={`reply-count-${c.code}`} className={`text-right text-sm ${n > MAX ? "font-semibold text-danger" : "text-muted"}`}>{t("desk.reply.count", { n })}</p>
          <button type="button" disabled={busy} onClick={() => void post(true)} className="btn-secondary btn-lg w-full">{t("desk.reply.preview")}</button>
        </>
      ) : (
        <section className="space-y-3" aria-label={t("desk.reply.previewTitle")}>
          <p className="text-base font-bold">{t("desk.reply.previewTitle")}</p>
          <ul><UpdateCard update={{ on: new Date().toISOString(), text: preview, ...now }} t={t} locale={locale} /></ul>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => setPreview(null)} className="btn-ghost btn-lg">{t("desk.reply.edit")}</button>
            <button type="button" disabled={busy} onClick={() => void post(false)} className="btn-primary btn-lg">{t("desk.reply.send")}</button>
          </div>
        </section>
      )}
      {error && <p role="alert" className="rounded-[12px] bg-danger-soft p-3 text-base text-danger">{error}</p>}
      {sent && <p role="status" className="rounded-[12px] bg-success-soft p-3 text-base text-success">{t("desk.reply.sent")}</p>}
    </div>
  );
}
