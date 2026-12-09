"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { useT } from "@/lib/i18n/client";

/** Shown only after LINE is configured as a Supabase custom OIDC provider (see docs/DEPLOY.md, step 9). */
export const lineLoginEnabled = () => process.env.NEXT_PUBLIC_LINE_LOGIN === "1";

/** Two-tap sign-in for people who use LINE but not email. Supabase runs the redirect flow. */
export function LineLoginButton() {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      const { error } = await (await supabase()).auth.signInWithOAuth({
        provider: "custom:line",
        options: { redirectTo: `${window.location.origin}/login` },
      });
      if (error) throw error;
    } catch {
      setError(t("login.lineFailed"));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button type="button" onClick={start} disabled={busy}
        className="btn btn-lg w-full bg-[#06C755] font-bold text-white hover:bg-[#05b34c] disabled:opacity-70">
        {busy ? t("login.lineOpening") : t("login.line")}
      </button>
      <p className="text-center text-sm text-muted">{t("login.lineNote")}</p>
      {error && <p className="text-base text-danger" role="alert">{error}</p>}
      <p className="flex items-center gap-3 pt-2 text-sm text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">{t("login.orEmail")}</p>
    </div>
  );
}
