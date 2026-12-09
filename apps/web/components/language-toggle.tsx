"use client";

import { useI18n } from "@/lib/i18n/client";
import type { Locale } from "@/lib/i18n";

const OPTIONS: { id: Locale; label: string; name: string }[] = [
  { id: "th", label: "ไทย", name: "ภาษาไทย" },
  { id: "en", label: "EN", name: "English" },
];

/** "ไทย | EN": two real buttons (Tab + Enter/Space), the current one marked with aria-pressed. */
export function LanguageToggle({ className = "", tone = "default" }: { className?: string; tone?: "default" | "sidebar" }) {
  const { locale, setLocale, t } = useI18n();
  const sidebar = tone === "sidebar";
  return (
    <div role="group" aria-label={t("lang.group")}
      className={`inline-flex shrink-0 items-center rounded-[12px] border text-sm font-semibold ${
        sidebar ? "border-white/15 bg-white/5" : "border-line bg-surface"} ${className}`}>
      {OPTIONS.map((o, i) => {
        const on = o.id === locale;
        return (
          <span key={o.id} className="flex items-center">
            {i > 0 && <span className={sidebar ? "px-0.5 text-sidebar-muted" : "px-0.5 text-muted"} aria-hidden>|</span>}
            <button type="button" lang={o.id} aria-pressed={on} aria-label={o.name}
              onClick={() => { if (!on) setLocale(o.id); }}
              className={`min-h-12 min-w-12 rounded-[11px] px-2.5 transition focus-visible:outline-2 focus-visible:outline-offset-1 ${
                on ? (sidebar ? "bg-sidebar-ink text-sidebar" : "bg-brand text-on-brand")
                  : (sidebar ? "text-sidebar-ink hover:bg-white/10" : "text-ink hover:bg-surface-2")}`}>
              {o.label}
            </button>
          </span>
        );
      })}
    </div>
  );
}
