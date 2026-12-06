"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { ApiError } from "@/lib/client-api";
import { homeFor, safeNextPath } from "@/lib/lots";
import { AUTH_MODE } from "@/lib/supabase";
import type { User } from "@/lib/types";
import { LineLoginButton, lineLoginEnabled } from "./line-login-button";
import { Logo } from "./logo";

const DEMO = [
  { phone: "0800000003", label: "ประชาชน (สมชาย)" },
  { phone: "0800000002", label: "เจ้าหน้าที่ จตุจักร" },
  { phone: "0800000004", label: "ผู้ขนส่ง" },
  { phone: "0800000005", label: "โรงงานรีไซเคิล" },
  { phone: "0800000006", label: "ร้านซ่อม" },
  { phone: "0800000001", label: "ผู้ดูแลระบบ" },
];

function useGoHome() {
  const router = useRouter();
  const params = useSearchParams();
  return (u: User) => {
    const next = params.get("next");
    router.push(safeNextPath(next) ?? homeFor(u.role));
  };
}

export function LoginForm() {
  return (
    <div className="card space-y-6 p-6">
      <div className="flex flex-col items-center gap-2 text-center">
        <Logo size={48} />
        <h1 className="text-2xl font-bold">เข้าสู่ระบบ หรือ สมัครสมาชิกฟรี</h1>
        <p className="text-base text-muted">{AUTH_MODE === "supabase"
          ? "ใส่อีเมล แล้วเราจะส่งรหัส 6 หลักไปที่อีเมลนั้น ไม่ต้องตั้งรหัสผ่าน ถ้ายังไม่เป็นสมาชิก ระบบสร้างบัตรให้ทันที"
          : "โหมดทดลอง: ใส่เบอร์มือถือเพื่อเข้าใช้ ไม่มีการส่งรหัส"}</p>
      </div>
      {AUTH_MODE === "supabase" ? <EmailOtp /> : <DevLogin />}
    </div>
  );
}

function EmailOtp() {
  const { sendEmailCode, verifyEmailCode, user } = useAuth();
  const goHome = useGoHome();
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
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await sendEmailCode(email.trim().toLowerCase());
      setSent(true);
      setCooldown(60);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "ส่งรหัสไม่สำเร็จ");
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
      setError(e instanceof ApiError ? e.message : "ยืนยันรหัสไม่สำเร็จ");
      setBusy(false);
    }
  }

  if (!sent) {
    return (
      <div className="space-y-3">
      {lineLoginEnabled() && <LineLoginButton />}
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <label className="block text-base font-semibold">
          อีเมล
          <input className="input mt-1.5 min-h-14 text-lg" type="email" autoComplete="email" inputMode="email" placeholder="you@example.com"
            value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        {error && <p className="text-base text-danger" role="alert">{error}</p>}
        <button className="btn-primary btn-lg w-full" disabled={busy}>{busy ? "กำลังส่ง…" : "ส่งรหัสเข้าสู่ระบบ"}</button>
      </form>
      </div>
    );
  }
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); verify(); }}>
      <p className="rounded-xl bg-brand-soft p-4 text-base">ส่งรหัสไปที่ <b>{email}</b> แล้ว ตรวจกล่องจดหมาย (และโฟลเดอร์สแปม) หรือกดลิงก์ในอีเมลก็ได้</p>
      <label className="block text-base font-semibold">
        รหัส 6 หลักจากอีเมล
        <input className="input mt-1.5 min-h-16 text-center font-mono text-4xl font-bold tracking-[0.35em]" inputMode="numeric" autoComplete="one-time-code"
          pattern="[0-9]*" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus required />
      </label>
      {error && <p className="text-base text-danger" role="alert">{error}</p>}
      <button className="btn-primary btn-lg w-full" disabled={busy || code.length < 6}>{busy ? "กำลังตรวจสอบ…" : "เข้าสู่ระบบ"}</button>
      <div className="flex justify-between gap-2 text-base">
        <button type="button" className="min-h-12 text-muted underline" onClick={() => { setSent(false); setCode(""); setError(null); }}>เปลี่ยนอีเมล</button>
        <button type="button" className="min-h-12 text-muted underline disabled:no-underline disabled:opacity-60" disabled={cooldown > 0 || busy} onClick={send}>
          {cooldown > 0 ? `ส่งใหม่ได้ใน ${cooldown} วิ` : "ส่งรหัสใหม่"}
        </button>
      </div>
    </form>
  );
}

function DevLogin() {
  const { devLogin } = useAuth();
  const goHome = useGoHome();
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(p: string) {
    setBusy(true);
    setError(null);
    try {
      goHome(await devLogin(p));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "เข้าสู่ระบบไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <form onSubmit={(e) => { e.preventDefault(); submit(phone); }} className="space-y-3">
        <label className="block text-base font-semibold">
          เบอร์มือถือ
          <input className="input mt-1.5 min-h-14 text-xl tracking-wider" inputMode="numeric" autoComplete="tel-national" placeholder="08x-xxx-xxxx"
            value={phone} onChange={(e) => setPhone(e.target.value)} required />
        </label>
        {error && <p className="text-base text-danger" role="alert">{error}</p>}
        <button className="btn-primary btn-lg w-full" disabled={busy}>{busy ? "กำลังเข้าสู่ระบบ…" : "ดำเนินการต่อ"}</button>
      </form>
      <div className="space-y-2 rounded-xl bg-surface-2 p-4">
        <p className="text-sm font-semibold text-muted">โหมดทดลองบนเครื่องนักพัฒนา (ไม่ส่ง OTP) — บัญชีตัวอย่าง</p>
        <div className="flex flex-wrap gap-2">
          {DEMO.map((d) => (
            <button key={d.phone} type="button" className="btn-ghost" disabled={busy} onClick={() => submit(d.phone)}>{d.label}</button>
          ))}
        </div>
      </div>
    </>
  );
}
