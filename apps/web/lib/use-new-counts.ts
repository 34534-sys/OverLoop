"use client";
// "ใหม่ N" badges on the officer menu: a light poll (on load, on focus, every 2 minutes), no sockets.
import { useCallback, useEffect, useState } from "react";
import { api } from "./client-api";
import type { NewCounts } from "./types";

export const SEEN_EVENT = "overloop:seen";
const POLL_MS = 2 * 60 * 1000;

/** Tells the API the officer opened a list, and lets the menu update its badge at once. */
export async function markSeen(area: keyof NewCounts): Promise<void> {
  try {
    const counts = await api<NewCounts>("/radar/seen", { method: "POST", body: JSON.stringify({ area }) });
    if (counts) window.dispatchEvent(new CustomEvent<NewCounts>(SEEN_EVENT, { detail: counts }));
  } catch {
    /* a badge is a hint: never block the list on it */
  }
}

export function useNewCounts(enabled: boolean): NewCounts | null {
  const [counts, setCounts] = useState<NewCounts | null>(null);
  const load = useCallback(() => {
    if (!enabled || (typeof document !== "undefined" && document.visibilityState === "hidden")) return;
    api<NewCounts>("/radar/seen").then(setCounts, () => {});
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    load();
    const id = window.setInterval(load, POLL_MS);
    const onSeen = (e: Event) => {
      const d = (e as CustomEvent<NewCounts | undefined>).detail;
      if (d) setCounts(d);
    };
    window.addEventListener("focus", load);
    window.addEventListener(SEEN_EVENT, onSeen);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", load);
      window.removeEventListener(SEEN_EVENT, onSeen);
    };
  }, [enabled, load]);
  return enabled ? counts : null;
}
