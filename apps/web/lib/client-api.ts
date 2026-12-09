"use client";
// Browser-side API calls. Dev mode keeps our own token in localStorage;
// Supabase mode asks supabase-js for the current (auto-refreshed) access token.
import { apiBase } from "./api-base";
import { AUTH_MODE, supabase } from "./supabase";

const API = apiBase(process.env.NEXT_PUBLIC_API_URL);
const TOKEN_KEY = "ecocycle.token";

export class ApiError extends Error {
  /** local: the web made this error (no API message), so the UI words it from the dictionary by code. */
  constructor(public status: number, public code: string, message: string, public local = false) {
    super(message);
  }
}

export async function getToken(): Promise<string | null> {
  if (AUTH_MODE === "supabase") {
    const { data } = await (await supabase()).auth.getSession();
    return data.session?.access_token ?? null;
  }
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode: session-only login */
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = await getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");

  let res: Response;
  try {
    res = await fetch(`${API}/api/v1${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, "network", "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ต", true);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const e = body?.error;
    throw new ApiError(res.status, e?.code ?? "unknown", e?.message ?? `เกิดข้อผิดพลาด (${res.status})`, !e?.message);
  }
  return body as T;
}
