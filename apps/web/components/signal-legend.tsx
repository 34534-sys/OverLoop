import { KIND_COLOR } from "@/lib/signals";
import { tTh, type T } from "@/lib/i18n";

/** Colours always come with words (never colour alone). */
export function SignalLegend({ className = "", t = tTh }: { className?: string; t?: T }) {
  const items: [string, string][] = [[KIND_COLOR.fire, t("signals.fire")], [KIND_COLOR.report, t("signals.report")], [KIND_COLOR.closed, t("signals.closed")]];
  return (
    <ul className={`flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted ${className}`} aria-label={t("signals.legend")}>
      {items.map(([c, l]) => <li key={l} className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full" style={{ background: c }} aria-hidden />{l}</li>)}
    </ul>
  );
}
