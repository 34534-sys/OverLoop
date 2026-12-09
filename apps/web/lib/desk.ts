import type { CaseStatus, Target } from "./types";
import { tTh, type T } from "./i18n";

// Case status and action labels live in the dictionaries: desk.caseStatus.* and desk.caseAction.*.

/** The next steps an officer may take, as the API allows them. */
export const NEXT_STATUS: Record<CaseStatus, CaseStatus[]> = {
  open: ["inspecting", "closed"],
  inspecting: ["found", "not_found", "closed"],
  found: ["closed"],
  not_found: ["closed"],
  closed: [],
};

export function scoreBand(score: number): "high" | "mid" | "low" {
  return score >= 70 ? "high" : score >= 40 ? "mid" : "low";
}

/** A facility target is named by the DIW register; an area target by where it is. */
export function targetTitle(target: Target, t: T = tTh): string {
  if (target.facility) return t("desk.facilityTitle", { name: target.facility.name, type: target.facility.type_code });
  return t("desk.areaTitle", { province: target.province });
}

export function targetHref(key: string): string {
  return `/desk/target?key=${encodeURIComponent(key)}`;
}

/** Great-circle distance in metres, for "how far am I from the target" on site. */
export function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(a))));
}

/** An id for one submission, so a retried upload is stored once. */
export function newClientRef(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `r-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
