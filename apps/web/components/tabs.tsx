"use client";

import { useId, useRef, useState } from "react";

export type Tab = { id: string; label: string; icon?: React.ReactNode; content: React.ReactNode };

/**
 * Accessible tabs (WAI-ARIA tabs pattern): ←/→ move and select, Home/End jump,
 * only the selected tab is in the Tab order. `pill` is the big segmented style for the staff bar.
 */
export function Tabs({ label, tabs, variant = "underline" }: { label: string; tabs: Tab[]; variant?: "underline" | "pill" }) {
  const [active, setActive] = useState(tabs[0]?.id);
  const base = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = tabs.find((t) => t.id === active) ?? tabs[0];
  const index = tabs.indexOf(current);

  function onKeyDown(e: React.KeyboardEvent) {
    const last = tabs.length - 1;
    const to = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setActive(tabs[to].id);
    refs.current[to]?.focus();
  }

  const pill = variant === "pill";
  return (
    <div className={pill ? "space-y-5" : ""}>
      <div role="tablist" aria-label={label} onKeyDown={onKeyDown}
        className={pill ? "grid grid-cols-2 gap-1 rounded-2xl bg-surface-2 p-1 sm:inline-flex sm:max-w-full sm:overflow-x-auto" : "flex gap-1 overflow-x-auto border-b border-line px-2"}>
        {tabs.map((t, i) => {
          const selected = t.id === current?.id;
          return (
            <button key={t.id} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" id={`${base}-${t.id}`}
              aria-selected={selected} aria-controls={`${base}-panel`} tabIndex={selected ? 0 : -1} onClick={() => setActive(t.id)}
              className={pill
                ? `inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl px-3 sm:px-4 text-base font-semibold whitespace-nowrap transition ${selected ? "bg-surface text-brand-strong shadow-sm" : "text-muted hover:text-ink"}`
                : `relative min-h-12 whitespace-nowrap px-3 text-base font-semibold transition ${selected ? "text-brand" : "text-muted hover:text-ink"}`}>
              {t.icon}
              {t.label}
              {!pill && selected && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand" aria-hidden />}
            </button>
          );
        })}
      </div>
      <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-${current?.id}`} tabIndex={0} className={pill ? "" : "p-5"}>
        {current?.content}
      </div>
    </div>
  );
}
