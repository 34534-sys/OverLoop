"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { useT } from "@/lib/i18n/client";

/** "RP 7k3p 9q", "rp-7k3p-9q" or a pasted link → "RP-7K3P-9Q"; null when it cannot be a report code. */
export function parseReportCode(raw: string): string | null {
  let c = raw.trim().toUpperCase();
  const slash = c.lastIndexOf("/");
  if (slash >= 0) c = c.slice(slash + 1);
  c = c.split("?")[0].replace(/[\s-]+/g, "");
  if (c.length === 8 && c.startsWith("RP")) c = c.slice(2);
  if (!/^[A-Z0-9]{6}$/.test(c)) return null;
  return `RP-${c.slice(0, 4)}-${c.slice(4)}`;
}

/** Type the RP code received after reporting and open its progress page. */
export function ReportCodeForm() {
  const router = useRouter();
  const t = useT();
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = parseReportCode(value);
    if (!code) {
      setError(t("codeForm.invalid"));
      return;
    }
    router.push(`/report/${code}`);
  }

  return (
    <form onSubmit={submit} className="space-y-2 print:hidden">
      <label htmlFor="report-code" className="block text-base font-medium">{t("codeForm.label")}</label>
      <div className="flex gap-2">
        <input id="report-code" className="input flex-1 font-mono uppercase" autoComplete="off" placeholder="RP-XXXX-XX"
          value={value} onChange={(e) => { setValue(e.target.value); setError(null); }} aria-invalid={error ? true : undefined} />
        <button className="btn-primary"><Search size={18} aria-hidden /> {t("codeForm.go")}</button>
      </div>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
    </form>
  );
}
