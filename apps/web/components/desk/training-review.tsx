"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";
import { useT } from "@/lib/i18n/client";

/** Independent admin adjudication for supervised ranking; inspection status alone is insufficient. */
export function TrainingReview({ code }: { code: string }) {
  const t = useT();
  const [label, setLabel] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/admin/radar/cases/${encodeURIComponent(code)}/training-review`, {
        method: "POST", body: JSON.stringify({ label, reason }),
      });
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("labels.reviewFailed"));
    } finally {
      setBusy(false);
    }
  };

  return <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4 print:hidden">
    <h2 className="text-lg font-bold">{t("labels.reviewTitle")}</h2>
    <p className="text-sm text-muted">{t("labels.reviewNote")}</p>
    <select aria-label={t("labels.reviewAria")} className="input w-full" value={label}
      onChange={(e) => { setLabel(e.target.value); setSaved(false); }}>
      <option value="">{t("labels.pickReview")}</option>
      <option value="confirmed">{t("labels.reviewConfirmed")}</option>
      <option value="ruled_out">{t("labels.reviewRuledOut")}</option>
      <option value="uncertain">{t("labels.reviewUncertain")}</option>
    </select>
    <textarea aria-label={t("labels.reasonAria")} className="input min-h-24 w-full" maxLength={2000} value={reason}
      onChange={(e) => { setReason(e.target.value); setSaved(false); }} placeholder={t("labels.reasonPlaceholder")} />
    <button type="button" className="btn-primary" disabled={busy || !label || reason.trim().length < 20} onClick={save}>{t("labels.saveReview")}</button>
    {saved && <p role="status" className="text-sm text-success">{t("labels.reviewSaved")}</p>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </section>;
}
