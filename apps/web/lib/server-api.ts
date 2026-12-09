// Server-only data access for public pages. Resolve at request time so a build
// without the API cannot cache empty results as real production data.
import "server-only";
import { apiBase } from "./api-base";
import type { Finding, PublicMap, PublicOutcome, PublicUpdate } from "./types";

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

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3100";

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
  status: "received" | "reviewing" | "inspecting" | "closed";
  created_on: string;
  /** Older API versions leave these out. */
  outcome?: PublicOutcome;
  findings?: Finding[];
  progress?: { stage: "received" | "reviewing" | "inspecting" | "closed"; on: string }[];
  updates?: PublicUpdate[];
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
