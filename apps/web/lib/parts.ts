import type { Observation, RubricPart } from "./integrity";
import type { ItemTagLabel } from "./types";

export type PartStatus = "needs_wipe" | "available" | "reserved" | "handed_over" | "used" | "destroyed" | "recycled";

export interface PartView {
  code: string;
  part_id: string;
  label: string;
  category_slug: string;
  status: PartStatus;
  stores_data: boolean;
  wipe_method: string | null;
  source_code: string;
  source_description: string;
  drop_point_name: string;
  drop_point_slug: string;
  reserved_by: string | null;
  reserve_expires_at: string | null;
  bonus_points: number;
  used_note?: string | null;
  distance_km?: number;
  created_at: string;
}

export const PART_STATUS: Record<PartStatus, { label: string; tone: string }> = {
  needs_wipe: { label: "รอล้างข้อมูล", tone: "badge-warn" },
  available: { label: "พร้อมให้จอง", tone: "badge-good" },
  reserved: { label: "จองแล้ว", tone: "badge-info" },
  handed_over: { label: "ส่งมอบแล้ว", tone: "badge-info" },
  used: { label: "ใช้ซ่อมแล้ว", tone: "badge-good" },
  destroyed: { label: "ทำลายแล้ว", tone: "badge-neutral" },
  recycled: { label: "ส่งรีไซเคิล", tone: "badge-neutral" },
};

export const WIPE_METHODS = [
  { value: "factory_reset", label: "รีเซ็ตค่าโรงงาน" },
  { value: "secure_erase", label: "Secure erase (ล้างทั้งดิสก์)" },
  { value: "destroyed", label: "ล้างไม่ได้ — ทำลายแล้ว" },
];

/** Parts to pre-tick for harvesting: salvageable ones the confirmed checklist marked "ok". */
export function harvestDefaults(observations: Observation[] | undefined, parts: RubricPart[]): string[] {
  if (!observations) return [];
  return parts.filter((p) => p.salvageable && observations.some((o) => o.part === p.id && o.state === "ok")).map((p) => p.id);
}

/** A 50×30 mm label for a harvested part; it names the source device instead of a condition. */
export function partLabel(p: PartView, categoryName = ""): ItemTagLabel {
  return {
    code: p.code,
    category_slug: p.category_slug,
    category_name: categoryName,
    condition: "repairable",
    description: `${p.label} · จาก ${p.source_description}`,
    drop_point_name: p.drop_point_name,
    received_at: p.created_at,
    kind_label: `อะไหล่ · จาก ${p.source_code}`,
  };
}

/** What the public item page shows for a part tag (no people, only the shop's name). */
export interface PublicPart {
  label: string;
  status: PartStatus;
  used_at: string | null;
  wiped: boolean;
  shop: string | null;
}

const PART_MESSAGE: Record<PartStatus, string> = {
  needs_wipe: "ถอดจากเครื่องแล้ว กำลังรอเจ้าหน้าที่ล้างข้อมูลก่อนส่งต่อ",
  available: "พร้อมส่งต่อให้ร้านซ่อมในเครือข่าย",
  reserved: "มีร้านซ่อมจองไว้แล้ว รอมารับที่จุดรับ",
  handed_over: "ร้านซ่อมรับไปแล้ว",
  used: "ถูกนำไปซ่อมอุปกรณ์ให้ใช้งานได้อีกครั้ง",
  destroyed: "ล้างข้อมูลไม่ได้ จึงทำลายเพื่อความปลอดภัยของข้อมูล และส่งรีไซเคิล",
  recycled: "ใช้งานต่อไม่ได้ จึงส่งรีไซเคิล",
};

export function partJourney(p: PublicPart): { steps: { label: string; done: boolean }[]; message: string } {
  const past = (s: PartStatus[]) => s.includes(p.status);
  const message = p.shop && past(["handed_over", "used"]) ? `${PART_MESSAGE[p.status]} · ${p.shop}` : PART_MESSAGE[p.status];
  return {
    message,
    steps: [
      { label: "ถอดจากเครื่อง", done: true },
      { label: p.wiped ? "ล้างข้อมูลแล้ว" : "ตรวจสภาพแล้ว", done: p.status !== "needs_wipe" },
      { label: "ร้านซ่อมรับไป", done: past(["handed_over", "used"]) },
      { label: "ใช้ซ่อมแล้ว", done: p.status === "used" },
    ],
  };
}
