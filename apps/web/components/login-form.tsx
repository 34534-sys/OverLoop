"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { useT } from "@/lib/i18n/client";
import { errorText } from "@/lib/i18n/errors";
import { homeFor, safeNextPath } from "@/lib/roles";
import { AUTH_MODE } from "@/lib/supabase";
import type { User } from "@/lib/types";
import { LineLoginButton, lineLoginEnabled } from "./line-login-button";
import { Logo } from "./logo";

const DEMO = [
  { phone: "0800000003", label: "login.demo.citizen" },
  { phone: "0800000007", label: "login.demo.officer" },
  { phone: "0800000001", label: "login.demo.admin" },
] as const;

function useGoHome() {
  const router = useRouter();
  const params = useSearchParams();
  return (u: User) => {
    const next = params.get("next");
    router.push(safeNextPath(next) ?? homeFor(u.role));
  };
}

export function LoginForm() {
  const t = useT();
  return (
    <div className="card space-y-6 p-6">
      <div className="flex flex-col items-center gap-2 text-center">
        <Logo size={48} />
        <h1 className="text-2xl font-bold">{t("login.title")}</h1>
        <p className="text-base text-muted">{AUTH_MODE === "supabase"
          ? t("login.emailIntro")
          : t("login.devIntro")}</p>
      </div>
      {AUTH_MODE === "supabase" ? <EmailOtp /> : <DevLogin />}
    </div>
  );
}

function EmailOtp() {
  const { sendEmailCode, verifyEmailCode, user } = useAuth();
  const goHome = useGoHome();
  const t = useT();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  // Signed in through the emailed magic link instead of the code.
  useEffect(() => {
    if (user) goHome(user);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run when the user appears
  }, [user]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await sendEmailCode(email.trim().toLowerCase());
      setSent(true);
      setCooldown(60);
    } catch (e) {
      setError(errorText(e, t, "login.sendFailed", true));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setError(null);
    try {
      goHome(await verifyEmailCode(email.trim().toLowerCase(), code.trim()));
    } catch (e) {
      setError(errorText(e, t, "login.verifyFailed", true));
      setBusy(false);
    }
  }

  if (!sent) {
    return (
      <div className="space-y-3">
      {lineLoginEnabled() && <LineLoginButton />}
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <label className="block text-base font-semibold">
          {t("login.email")}
          <input className="input mt-1.5 min-h-14 text-lg" type="email" autoComplete="email" inputMode="email" placeholder="you@example.com"
            value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        {error && <p className="text-base text-danger" role="alert">{error}</p>}
        <button className="btn-primary btn-lg w-full" disabled={busy}>{busy ? t("login.sending") : t("login.sendCode")}</button>
      </form>
      </div>
    );
  }
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); verify(); }}>
      <p className="rounded-xl bg-brand-soft p-4 text-base">{(() => { const [a, b] = t("login.sentTo", { email: "\u0000" }).split("\u0000"); return <>{a}<b>{email}</b>{b}</>; })()}</p>
      <label className="block text-base font-semibold">
        {t("login.code")}
        <input className="input mt-1.5 min-h-16 text-center font-mono text-4xl font-bold tracking-[0.35em]" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]*" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus required />
      </label>
      {error && <p className="text-base text-danger" role="alert">{error}</p>}
      <button className="btn-primary btn-lg w-full" disabled={busy || code.length < 6}>{busy ? t("login.checking") : t("login.submit")}</button>
      <div className="flex justify-between gap-2 text-base">
        <button type="button" className="min-h-12 text-muted underline" onClick={() => { setSent(false); setCode(""); setError(null); }}>{t("login.changeEmail")}</button>
        <button type="button" className="min-h-12 text-muted underline disabled:no-underline disabled:opacity-60" disabled={cooldown > 0 || busy} onClick={send}>
          {cooldown > 0 ? t("login.resendIn", { n: cooldown }) : t("login.resend")}
        </button>
      </div>
    </form>
  );
}

function DevLogin() {
  const { devLogin } = useAuth();
  const goHome = useGoHome();
  const t = useT();
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(p: string) {
    setBusy(true);
    setError(null);
    try {
      goHome(await devLogin(p));
    } catch (e) {
      setError(errorText(e, t, "login.loginFailed", true));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); submit(phone); }} className="space-y-3">
        <label className="block text-base font-semibold">
          {t("login.phone")}
          <input className="input mt-1.5 min-h-14 text-xl tracking-wider" inputMode="numeric" autoComplete="tel-national" placeholder="08x-xxx-xxxx"
            value={phone} onChange={(e) => setPhone(e.target.value)} required />
        </label>
        {error && <p className="text-base text-danger" role="alert">{error}</p>}
        <button className="btn-primary btn-lg w-full" disabled={busy}>{busy ? t("login.signingIn") : t("login.continue")}</button>
      </form>
      <div className="space-y-2 rounded-xl bg-surface-2 p-4">
        <p className="text-sm font-semibold text-muted">{t("login.demoTitle")}</p>
        <div className="flex flex-wrap gap-2">
          {DEMO.map((d) => (
            <button key={d.phone} type="button" className="btn-ghost" disabled={busy} onClick={() => submit(d.phone)}>{t(d.label)}</button>
          ))}
        </div>
      </div>
    </>
  );
}
