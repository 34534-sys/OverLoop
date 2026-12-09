"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";
import { useT } from "@/lib/i18n/client";
import type { TKey } from "@/lib/i18n";

const VISIBLE = ["smoke", "fire", "waste_pile", "chemical_drums", "ewaste", "truck", "ground_change"] as const;
const QUALITY = ["usable", "blurry", "dark", "unusable"] as const;
const ALONE = ["none", "unclear"] as const;

/**
 * What an officer sees in the photos (label schema v1). This is not the inspection result:
 * a photo can show smoke while the inspection later finds nothing, and vice versa.
 */
export function PhotoLabel({ code }: { code: string }) {
  const t = useT();
  const [visible, setVisible] = useState<string[]>([]);
  const [quality, setQuality] = useState("usable");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  const toggle = (v: string) => {
    setState("idle");
    setVisible((cur) => {
      if (v === "none" || v === "unclear") return cur.includes(v) ? [] : [v];
      const base = cur.filter((x) => x !== "none" && x !== "unclear");
      return base.includes(v) ? base.filter((x) => x !== v) : [...base, v];
    });
  };

  const save = async () => {
    setState("saving");
    setError(null);
    try {
      await api(`/radar/reports/${code}/annotation`, { method: "POST", body: JSON.stringify({ visible, quality }) });
      setState("saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : t("labels.saveFailed"));
      setState("idle");
    }
  };

  const chip = (v: (typeof VISIBLE)[number] | (typeof ALONE)[number]) => (
    <label key={v} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[10px] border px-3 text-base ${visible.includes(v) ? "border-brand bg-brand-soft font-semibold text-brand-strong" : "border-line"}`}>
      <input type="checkbox" checked={visible.includes(v)} onChange={() => toggle(v)} className="h-5 w-5 accent-[var(--brand)]" />{t(`labels.visible.${v}` as TKey)}
    </label>
  );

  return (
    <fieldset className="space-y-2 rounded-[12px] bg-surface-2 p-3">
      <legend className="text-sm font-semibold text-muted">{t("labels.photoLegend")}</legend>
      <div className="flex flex-wrap gap-2">{VISIBLE.map(chip)}</div>
      <div className="flex flex-wrap gap-2">{ALONE.map(chip)}</div>
      <label className="flex flex-wrap items-center gap-2 text-base">
        <span className="text-sm font-semibold text-muted">{t("labels.photoQuality")}</span>
        <select value={quality} onChange={(e) => { setQuality(e.target.value); setState("idle"); }} className="input w-auto min-w-36">
          {QUALITY.map((v) => <option key={v} value={v}>{t(`labels.quality.${v}`)}</option>)}
        </select>
      </label>
      <div className="flex items-center gap-3">
        <button type="button" disabled={visible.length === 0 || state === "saving"} onClick={save} className="btn-primary">{t("labels.save")}</button>
        {state === "saved" && <span role="status" className="text-base text-success">{t("labels.saved")}</span>}
      </div>
      {error && <p role="alert" className="text-base text-danger">{error}</p>}
    </fieldset>
  );
}
