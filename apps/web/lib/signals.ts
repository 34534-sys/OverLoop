import type { PublicCell, PublicProvince } from "./types";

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

export function cellLines(c: PublicCell): string[] {
  const out: string[] = [];
  if (c.hotspots > 0) out.push(`ดาวเทียมพบไฟ ${c.fire_days} วัน`);
  if (c.reports > 0) out.push(`ประชาชนแจ้ง ${c.reports} เรื่อง`);
  if (c.air > 0) out.push(`ค่าฝุ่นพุ่งผิดปกติ ${c.air} ครั้ง`);
  if (c.satellite > 0) out.push(`ภาพดาวเทียมพื้นที่เปลี่ยน ${c.satellite} ครั้ง`);
  return out;
}

export function statusLabel(s: PublicCell["status"]): string {
  return {
    inspecting: "เจ้าหน้าที่กำลังลงตรวจ",
    open: "เจ้าหน้าที่รับเรื่องแล้ว",
    closed: "ตรวจแล้ว ปิดเรื่อง",
    none: "ยังไม่มีเจ้าหน้าที่รับเรื่อง",
  }[s];
}

export function provinceRows(ps: PublicProvince[]) {
  const sorted = [...ps].sort((a, b) => b.cells - a.cells || a.province.localeCompare(b.province, "th"));
  const max = sorted[0]?.cells || 1;
  return sorted.map((p) => ({ ...p, share: p.cells / max }));
}
