// Server-only data access for public pages. Resolve at request time so a build
// without the API cannot cache empty results as real production data.
import "server-only";
import { apiBase } from "./api-base";
import type { Category, DropPoint, ItemView, Lot, MonthlyImpact, PublicMap, Stats } from "./types";

// Server-side calls go straight to the API (in the single container: http://127.0.0.1:8080).
const API = process.env.API_URL_INTERNAL || apiBase(process.env.NEXT_PUBLIC_API_URL) || "http://localhost:8080";

async function get<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API}/api/v1${path}`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    // API down (e.g. during a build without backend): render gracefully instead of crashing.
    return null;
  }
}

export async function getCategories(): Promise<Category[]> {
  return (await getCategoriesOrNull()) ?? [];
}

/** Keep a failed category request distinct from a valid empty catalogue. */
export async function getCategoriesOrNull(): Promise<Category[] | null> {
  return get<Category[]>("/categories");
}

/** null means unknown slug; undefined means the API could not be reached. */
export async function getCategory(slug: string): Promise<Category | null | undefined> {
  try {
    const res = await fetch(`${API}/api/v1/categories/${encodeURIComponent(slug)}`, { cache: "no-store" });
    if (res.status === 404) return null;
    if (!res.ok) return undefined;
    return (await res.json()) as Category;
  } catch {
    return undefined;
  }
}

export async function getDropPoints(): Promise<DropPoint[]> {
  return (await getDropPointsOrNull()) ?? [];
}

/** Preserve the difference between an empty directory and an unavailable API. */
export async function getDropPointsOrNull(): Promise<DropPoint[] | null> {
  return get<DropPoint[]>("/drop-points");
}

export async function getDropPoint(slug: string): Promise<DropPoint | null> {
  return get<DropPoint>(`/drop-points/${encodeURIComponent(slug)}`);
}

export async function getStats(): Promise<Stats | null> {
  return get<Stats>("/stats");
}

export async function getMonthlyImpact(month: string): Promise<MonthlyImpact | null> {
  try {
    const res = await fetch(`${API}/api/v1/impact/monthly?month=${encodeURIComponent(month)}`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as MonthlyImpact;
  } catch { return null; }
}

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3100";

/** Public tracking data — not cached: the lot moves along the chain. */
export async function getLot(code: string): Promise<Lot | null> {
  try {
    const res = await fetch(`${API}/api/v1/track/${encodeURIComponent(code)}`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as Lot;
  } catch {
    return null;
  }
}

/** Public item-tag data — not cached: the item's lot moves along the chain. */
export async function getItem(code: string): Promise<ItemView | null> {
  try {
    const res = await fetch(`${API}/api/v1/items/${encodeURIComponent(code)}`, { cache: "no-store" });
    if (!res.ok) return null;
    return (await res.json()) as ItemView;
  } catch {
    return null;
  }
}

/** The anonymous signal map; null when the API cannot be reached (never an empty map in its place). */
export async function getPublicRadar(days: number, province = ""): Promise<PublicMap | null> {
  const q = new URLSearchParams({ days: String(days) });
  if (province) q.set("province", province);
  return get<PublicMap>(`/radar/public?${q}`);
}

export interface ReportStatusView {
  code: string;
  kind: string;
  kind_label: string;
  province: string;
  status: "received" | "reviewing" | "closed";
  created_on: string;
}

/** null = no such code; undefined = the API could not be reached. */
export async function getReportStatus(code: string): Promise<ReportStatusView | null | undefined> {
  try {
    const res = await fetch(`${API}/api/v1/reports/${encodeURIComponent(code)}`, { cache: "no-store" });
    if (res.status === 404) return null;
    if (!res.ok) return undefined;
    return (await res.json()) as ReportStatusView;
  } catch {
    return undefined;
  }
}
