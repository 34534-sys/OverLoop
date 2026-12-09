"use client";

import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { useT } from "@/lib/i18n/client";

type Theme = "light" | "dark";

function current(): Theme {
  const set = document.documentElement.dataset.theme;
  if (set === "dark" || set === "light") return set;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

const EVENT = "themechange";

/** Re-render every toggle on the page when the theme changes here or in the system settings. */
function subscribe(cb: () => void) {
  const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
  window.addEventListener(EVENT, cb);
  mq?.addEventListener?.("change", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    mq?.removeEventListener?.("change", cb);
  };
}

/** Light/dark switch: starts from the system setting, remembers the person's choice. */
/** compact: icon only on small screens (the name stays for screen readers). */
export function ThemeToggle({ className = "", compact = false }: { className?: string; compact?: boolean }) {
  const theme = useSyncExternalStore(subscribe, current, () => "light" as Theme);
  const t = useT();

  function toggle() {
    const next: Theme = current() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("theme", next); } catch { /* private mode: still switches for this visit */ }
    window.dispatchEvent(new Event(EVENT));
  }

  const dark = theme === "dark";
  return (
    <button type="button" onClick={toggle}
      className={`inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-[12px] border border-line bg-surface px-3 text-sm font-semibold text-ink transition hover:bg-surface-2 ${className}`}>
      {dark ? <Sun size={20} aria-hidden /> : <Moon size={20} aria-hidden />}
      <span className={compact ? "sr-only sm:not-sr-only" : undefined}>{dark ? t("theme.light") : t("theme.dark")}</span>
    </button>
  );
}
