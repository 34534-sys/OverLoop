"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { apiBase } from "@/lib/api-base";
import { getToken } from "@/lib/client-api";
import { useT } from "@/lib/i18n/client";

const API = apiBase(process.env.NEXT_PUBLIC_API_URL);

/** Downloads a province-scoped CSV with the officer's token (the file is never a public link). */
export function DownloadCsv({ path, filename }: { path: string; filename: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const download = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const token = await getToken();
      const res = await fetch(`${API}/api/v1${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) throw new Error(String(res.status));
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2 print:hidden">
      <button type="button" className="btn-ghost" onClick={() => void download()} disabled={busy} aria-busy={busy}>
        <Download size={18} aria-hidden /> {t("desk.downloadCsv")}
      </button>
      {failed && <span role="alert" className="text-sm text-danger">{t("desk.downloadFailed")}</span>}
    </span>
  );
}
