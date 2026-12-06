import type { LotSummary } from "@/lib/types";

/** A row of summary numbers above a list (EarthTrace-style registry header). */
export function StatRow({ items }: { items: { label: string; value: string; tone?: "warn" | "danger" }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {items.map((i) => (
        <div key={i.label} className="stat-card">
          <dt className="text-xs text-muted">{i.label}</dt>
          <dd className={`mt-1 text-2xl font-bold tabular-nums ${i.tone === "warn" ? "text-accent" : i.tone === "danger" ? "text-danger" : ""}`}>{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Counts for a list of lots: where they are and how many need a weight review. */
export function lotStats(lots: LotSummary[]) {
  return {
    total: lots.length,
    open: lots.filter((l) => l.status === "open").length,
    moving: lots.filter((l) => l.status === "sealed" || l.status === "in_transit" || l.status === "received").length,
    done: lots.filter((l) => l.status === "completed").length,
    flagged: lots.filter((l) => l.flagged).length,
    openKg: lots.filter((l) => l.status === "open").reduce((s, l) => s + l.items_kg, 0),
  };
}
