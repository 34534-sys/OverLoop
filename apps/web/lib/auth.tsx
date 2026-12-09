"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, ApiError, getToken, setToken } from "./client-api";
import { AUTH_MODE, supabase } from "./supabase";
import type { User } from "./types";

interface AuthState {
  user: User | null;
  loading: boolean;
  /** Dev mode only: phone login without OTP. */
  devLogin: (phone: string) => Promise<User>;
  /** Supabase mode: email a one-time code (also works as a magic link). */
  sendEmailCode: (email: string) => Promise<void>;
  verifyEmailCode: (email: string, code: string) => Promise<User>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

async function loadMe(): Promise<User | null> {
  if (!(await getToken())) return null;
  try {
    return await api<User>("/me");
  } catch (e) {
    if (e instanceof ApiError && e.status === 401 && AUTH_MODE === "dev") setToken(null);
    return null;
  }
}

function authError(message: string): never {
  // Supabase messages are English; the common cases get a code the UI words per language (lib/i18n/errors.ts).
  const m = message.toLowerCase();
  if (m.includes("expired") || m.includes("invalid")) throw new ApiError(400, "bad_code", "รหัสไม่ถูกต้องหรือหมดอายุ กรุณาขอรหัสใหม่", true);
  if (m.includes("rate") || m.includes("seconds")) throw new ApiError(429, "rate_limited", "ขอรหัสถี่เกินไป กรุณารอสักครู่แล้วลองใหม่", true);
  throw new ApiError(400, "auth", message);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setUser(await loadMe());
    setLoading(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    loadMe().then((me) => {
      if (cancelled) return;
      setUser(me);
      setLoading(false);
    });
    if (AUTH_MODE !== "supabase") {
      return () => {
        cancelled = true;
      };
    }
    // Magic-link sign-ins, sign-outs in other tabs and expired refresh tokens.
    void supabase().then((client) => {
      if (cancelled) return;
      const { data } = client.auth.onAuthStateChange((event) => {
        if (event === "SIGNED_IN" || event === "SIGNED_OUT") {
          loadMe().then((me) => !cancelled && setUser(me));
        }
      });
      unsubscribe = () => data.subscription.unsubscribe();
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  const devLogin = useCallback(async (phone: string) => {
    const res = await api<{ token: string; user: User }>("/auth/dev-login", {
      method: "POST",
      body: JSON.stringify({ phone }),
    });
    setToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const sendEmailCode = useCallback(async (email: string) => {
    const { error } = await (await supabase()).auth.signInWithOtp({
      email,
      options: { shouldCreateUser: true, emailRedirectTo: `${window.location.origin}/login` },
    });
    if (error) authError(error.message);
  }, []);

  const verifyEmailCode = useCallback(async (email: string, code: string) => {
    const { error } = await (await supabase()).auth.verifyOtp({ email, token: code, type: "email" });
    if (error) authError(error.message);
    const me = await api<User>("/me");
    setUser(me);
    return me;
  }, []);

  const logout = useCallback(async () => {
    if (AUTH_MODE === "supabase") await (await supabase()).auth.signOut();
    else setToken(null);
    setUser(null);
  }, []);

  return (
    <AuthContext value={{ user, loading, devLogin, sendEmailCode, verifyEmailCode, logout, refresh }}>{children}</AuthContext>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
