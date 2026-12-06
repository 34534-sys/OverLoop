"use client";

import type { SupabaseClient } from "@supabase/supabase-js";

/** "supabase" in production (email OTP), "dev" locally (phone login without OTP). */
export const AUTH_MODE = process.env.NEXT_PUBLIC_AUTH_MODE === "supabase" ? "supabase" : "dev";

let client: Promise<SupabaseClient> | null = null;

export function supabase(): Promise<SupabaseClient> {
  if (!client) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set");
    client = import("@supabase/supabase-js").then(({ createClient }) =>
      createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } }));
  }
  return client;
}
