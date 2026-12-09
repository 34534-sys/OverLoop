import type { PublicCell, PublicProvince } from "./types";
import { tTh, type T } from "./i18n";

export type CellKind = "fire" | "report" | "closed" | "other";

/** Colour family for a public cell: grey once officers closed it, ember for fires, amber for reports. */
export function cellKind(c: PublicCell): CellKind {
  if (c.status === "closed") return "closed";
  if (c.reports > 0 && c.fire_days < 2) return "report";
  if (c.hotspots > 0) return "fire";
  if (c.reports > 0) return "report";
  return "other";
}

export const KIND_COLOR: Record<CellKind, string> = {
  fire: "#c2410c",
  report: "#e0a21a",
  closed: "#8b98a3",
  other: "#0e4f5c",
};

export function cellLines(c: PublicCell, t: T = tTh): string[] {
  const out: string[] = [];
  if (c.hotspots > 0) out.push(t("signals.lineFire", { n: c.fire_days }));
  if (c.reports > 0) out.push(t("signals.lineReports", { n: c.reports }));
  if (c.air > 0) out.push(t("signals.lineAir", { n: c.air }));
  if (c.satellite > 0) out.push(t("signals.lineSatellite", { n: c.satellite }));
  return out;
}

export function statusLabel(s: PublicCell["status"], t: T = tTh): string {
  return t(`signals.status.${s}`);
}

export function provinceRows(ps: PublicProvince[]) {
  const sorted = [...ps].sort((a, b) => b.cells - a.cells || a.province.localeCompare(b.province, "th"));
  const max = sorted[0]?.cells || 1;
  return sorted.map((p) => ({ ...p, share: p.cells / max }));
}
