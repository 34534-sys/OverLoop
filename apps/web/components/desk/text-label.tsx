"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";
import { useT } from "@/lib/i18n/client";

const CATEGORIES = ["burning", "dumping", "truck", "smell", "unrelated", "unclear"] as const;
const QUALITIES = ["usable", "ambiguous", "unusable"] as const;

/** Officers explicitly review and redact a consented narrative before it enters a training export. */
export function TextLabel({ code, story }: { code: string; story: string }) {
  const t = useT();
  const [text, setText] = useState(story);
  const [category, setCategory] = useState("");
  const [quality, setQuality] = useState("usable");
  const [confirmed, setConfirmed] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setState("saving");
    setError(null);
    try {
      await api(`/radar/reports/${encodeURIComponent(code)}/text-annotation`, {
        method: "POST", body: JSON.stringify({ text, category, quality, redaction_confirmed: confirmed }),
      });
      setState("saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : t("labels.saveFailed"));
      setState("idle");
    }
  };

  return <fieldset className="space-y-2 rounded-[12px] bg-surface-2 p-3">
    <legend className="text-sm font-semibold text-muted">{t("labels.textLegend")}</legend>
    <label className="block text-sm font-semibold">{t("labels.textRedacted")}
      <textarea value={text} maxLength={1000} rows={3} className="input mt-1 w-full" aria-label={t("labels.textAria")}
        onChange={(e) => { setText(e.target.value); setState("idle"); }} />
    </label>
    <div className="flex flex-wrap gap-2">
      <select className="input min-w-44" aria-label={t("labels.textKind")} value={category}
        onChange={(e) => { setCategory(e.target.value); setState("idle"); }}>
        <option value="">{t("labels.pickKind")}</option>
        {CATEGORIES.map((value) => <option key={value} value={value}>{t(`labels.categories.${value}`)}</option>)}
      </select>
      <select className="input min-w-36" aria-label={t("labels.textQuality")} value={quality}
        onChange={(e) => { setQuality(e.target.value); setState("idle"); }}>
        {QUALITIES.map((value) => <option key={value} value={value}>{t(`labels.textQualities.${value}`)}</option>)}
      </select>
    </div>
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} className="mt-1 h-5 w-5"
      onChange={(e) => { setConfirmed(e.target.checked); setState("idle"); }} />{t("labels.redactionCheck")}</label>
    <div className="flex items-center gap-3"><button type="button" className="btn-primary" disabled={!category || !confirmed || text.trim().length < 10 || state === "saving"}
      onClick={save}>{t("labels.saveText")}</button>{state === "saved" && <span role="status" className="text-sm text-success">{t("labels.saved")}</span>}</div>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </fieldset>;
}
