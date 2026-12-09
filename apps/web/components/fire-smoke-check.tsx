"use client";

import { useState } from "react";
import { api } from "@/lib/client-api";
import { useT } from "@/lib/i18n/client";

type Result = {
  smoke_probability: number;
  fire_probability: number;
  waste_pile_probability: number;
  model: string;
  scope: string;
};

export function FireSmokeCheck() {
  const t = useT();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function analyze() {
    if (!file) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const body = new FormData();
      body.append("image", file);
      setResult(await api<Result>("/fire-smoke", { method: "POST", body }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("fireSmoke.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <label className="block space-y-2 text-sm font-medium text-slate-800">
        <span>{t("fireSmoke.choose")}</span>
        <input type="file" accept="image/jpeg,image/png" onChange={(event) => {
          setFile(event.target.files?.[0] ?? null);
          setResult(null);
          setError("");
        }} className="block w-full text-sm" />
      </label>
      <button type="button" disabled={!file || busy || (file?.size ?? 0) > 5 * 1024 * 1024}
        onClick={analyze} className="rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white disabled:opacity-50">
        {busy ? t("fireSmoke.analyzing") : t("fireSmoke.analyze")}
      </button>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {result && <div role="status" className="space-y-2 rounded-xl bg-slate-50 p-4 text-sm text-slate-800">
        <p>{t("fireSmoke.smoke")}: {(result.smoke_probability * 100).toFixed(1)}%</p>
        <p>{t("fireSmoke.fire")}: {(result.fire_probability * 100).toFixed(1)}%</p>
        <p>{t("fireSmoke.wastePile")}: {(result.waste_pile_probability * 100).toFixed(1)}%</p>
      </div>}
      <p className="text-xs text-slate-600">{t("fireSmoke.note")}</p>
    </div>
  );
}
