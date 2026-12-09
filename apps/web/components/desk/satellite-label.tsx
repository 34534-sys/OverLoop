"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";
import { useT } from "@/lib/i18n/client";

const VISIBLE = ["burn_scar", "bare_soil", "vegetation_loss", "water_change", "no_clear_change", "unclear"] as const;
const QUALITY = ["usable", "cloudy", "misaligned", "unusable"] as const;

/** Human visual label for future satellite model training, separate from an inspection outcome. */
export function SatelliteLabel({ signalId }: { signalId: string }) {
  const t = useT();
  const [visible, setVisible] = useState("");
  const [quality, setQuality] = useState("usable");
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setState("saving");
    setError(null);
    try {
      await api(`/radar/signals/${encodeURIComponent(signalId)}/annotation`, {
        method: "POST", body: JSON.stringify({ visible, quality }),
      });
      setState("saved");
    } catch (e) {
      setError(e instanceof Error ? e.message : t("labels.saveFailed"));
      setState("idle");
    }
  };

  return <fieldset className="mt-2 space-y-2 border-t border-line pt-2 print:hidden">
    <legend className="text-sm font-semibold">{t("labels.satLegend")}</legend>
    <div className="flex flex-wrap gap-2">
      <select aria-label={t("labels.satVisibleAria")} className="input min-w-48" value={visible}
        onChange={(e) => { setVisible(e.target.value); setState("idle"); }}>
        <option value="">{t("labels.pickVisible")}</option>
        {VISIBLE.map((value) => <option key={value} value={value}>{t(`labels.satVisible.${value}`)}</option>)}
      </select>
      <select aria-label={t("labels.satQualityAria")} className="input min-w-36" value={quality}
        onChange={(e) => { setQuality(e.target.value); setState("idle"); }}>
        {QUALITY.map((value) => <option key={value} value={value}>{t(`labels.quality.${value}`)}</option>)}
      </select>
      <button type="button" className="btn-primary" disabled={!visible || state === "saving"} onClick={save}>{t("labels.save")}</button>
    </div>
    {state === "saved" && <p role="status" className="text-sm text-success">{t("labels.saved")}</p>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
  </fieldset>;
}
