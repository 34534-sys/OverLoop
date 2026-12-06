import type { CaseStatus, Target } from "./types";

export const CASE_LABEL: Record<CaseStatus, string> = {
  open: "รับเรื่องแล้ว",
  inspecting: "กำลังลงตรวจ",
  found: "ตรวจพบการกระทำผิด",
  not_found: "ตรวจแล้วไม่พบ",
  closed: "ปิดเคส",
};

/** The next steps an officer may take, as the API allows them. */
export const NEXT_STATUS: Record<CaseStatus, CaseStatus[]> = {
  open: ["inspecting", "closed"],
  inspecting: ["found", "not_found", "closed"],
  found: ["closed"],
  not_found: ["closed"],
  closed: [],
};

export const ACTION_LABEL: Record<CaseStatus, string> = {
  open: "เปิดเคส",
  inspecting: "เริ่มลงตรวจ",
  found: "พบการกระทำผิด",
  not_found: "ไม่พบ",
  closed: "ปิดเคส",
};

export function scoreBand(score: number): "high" | "mid" | "low" {
  return score >= 70 ? "high" : score >= 40 ? "mid" : "low";
}

/** A facility target is named by the DIW register; an area target by where it is. */
export function targetTitle(t: Target): string {
  if (t.facility) return `${t.facility.name} · ลำดับ ${t.facility.type_code}`;
  return `จุดไม่มีทะเบียน · จ.${t.province}`;
}

export function targetHref(key: string): string {
  return `/desk/target?key=${encodeURIComponent(key)}`;
}
