import type { LotEvent, LotStatus, Role, Stream } from "./types";

export const STATUS: Record<LotStatus, { label: string; tone: string }> = {
  open: { label: "ที่จุดรับ", tone: "badge-neutral" },
  sealed: { label: "ปิดล็อตแล้ว", tone: "badge-info" },
  in_transit: { label: "กำลังขนส่ง", tone: "badge-info" },
  received: { label: "ถึงโรงงานแล้ว", tone: "badge-good" },
  completed: { label: "แปรรูปแล้ว", tone: "badge-good" },
  cancelled: { label: "ยกเลิก", tone: "badge-danger" },
};

/** The four steps shown in the public stepper (cancelled lots are shown separately). */
export const STEPS: LotStatus[] = ["open", "sealed", "in_transit", "received", "completed"];

export const STREAM: Record<Stream, { label: string }> = {
  general: { label: "ทั่วไป" },
  hazardous: { label: "อันตราย" },
};

export const EVENT_LABEL: Record<LotEvent["type"], string> = {
  created: "เปิดล็อตที่จุดรับ",
  sealed: "ปิดล็อตและชั่งน้ำหนัก",
  picked_up: "ผู้ขนส่งรับของ",
  received: "โรงงานรับเข้า",
  completed: "แปรรูปเสร็จ",
  cancelled: "ยกเลิกล็อต",
  flag_resolved: "ผู้ดูแลตรวจสอบน้ำหนักแล้ว",
};

export const STAGE_LABEL = { seal: "ตอนปิดล็อต", pickup: "ตอนรถมารับ", receive: "ตอนโรงงานรับ" } as const;

export const ROLE_LABEL: Record<Role, string> = {
  citizen: "ประชาชน",
  staff: "เจ้าหน้าที่จุดรับ",
  admin: "ผู้ดูแลระบบ",
  transporter: "ผู้ขนส่ง",
  recycler: "โรงงานรีไซเคิล",
  repairer: "ร้านซ่อม",
  officer: "เจ้าหน้าที่ตรวจสอบ",
};

/** Where each role does its work after login. */
export function homeFor(role: Role): string {
  switch (role) {
    case "staff":
      return "/staff";
    case "transporter":
    case "recycler":
      return "/chain";
    case "repairer":
      return "/parts";
    case "admin":
      return "/admin";
    case "officer":
      return "/desk";
    default:
      return "/me";
  }
}

/** Mirrors the API: |diff| ≤ max(expected × 3%, 0.5 kg). Preview only. */
export function withinTolerance(expected: number, actual: number) {
  const diff = actual - expected;
  return { ok: Math.abs(diff) <= Math.max(expected * 0.03, 0.5) + 1e-9, pct: expected > 0 ? (diff / expected) * 100 : 0, diff };
}

function lastSegment(raw: string) {
  let c = raw.trim().toUpperCase();
  const slash = c.lastIndexOf("/");
  if (slash >= 0) c = c.slice(slash + 1);
  return c.split("?")[0];
}

/** Accepts a bare code, "8F3K2P", or a scanned tracking URL. */
export function parseLotCode(raw: string): string {
  const c = lastSegment(raw);
  return c.startsWith("WT-") ? c : `WT-${c}`;
}

/** Item tag codes are stored as IT-XXXXXXXX and shown as IT-XXXX-XXXX. */
export function formatItemCode(code: string) {
  const body = code.replace(/^IT-/, "").replace(/-/g, "");
  return body.length === 8 ? `IT-${body.slice(0, 4)}-${body.slice(4)}` : code;
}

/** Tells a scanned/typed code apart: Waste Tag (lot) or item tag. */
export function parseAnyCode(raw: string): { kind: "lot" | "item"; code: string } | null {
  // People type codes the way they read them off paper: spaces, lowercase, extra dashes.
  const c = lastSegment(raw).replace(/[\s-]+/g, "");
  if (!c) return null;
  if (c.startsWith("WT") && c.length === 8) return { kind: "lot", code: `WT-${c.slice(2)}` };
  if (c.startsWith("IT") && c.length === 10) return { kind: "item", code: `IT-${c.slice(2)}` };
  if (raw.includes("/i/") || c.length === 8) return { kind: "item", code: `IT-${c.replace(/^IT/, "")}` };
  return { kind: "lot", code: `WT-${c.replace(/^WT/, "")}` };
}

export function getPosition(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { timeout: 8000, maximumAge: 60000 },
    );
  });
}

/** How many item labels the counter will print: one per piece for "unit" categories, one per row for "bag". */
export function countTags(
  rows: { category_slug: string; qty: string }[],
  cats: { slug: string; tag_mode: "unit" | "bag" }[],
): number {
  return rows.reduce((sum, r) => {
    const cat = cats.find((c) => c.slug === r.category_slug);
    const qty = parseInt(r.qty, 10);
    if (!cat || !(qty > 0)) return sum;
    return sum + (cat.tag_mode === "unit" ? qty : 1);
  }, 0);
}

/** Second line under an item's name on its public page. */
export function itemSubtitle(item: { description: string; category_name: string; sibling_count: number }): string {
  const parts = [
    item.description !== item.category_name ? item.category_name : null,
    item.sibling_count > 1 ? `1 ใน ${item.sibling_count} ชิ้นที่ส่งพร้อมกัน` : null,
  ].filter(Boolean);
  return parts.join(" · ") || "ส่งคืนแบบรายชิ้น";
}

/** Where to go after login: only same-site paths ("/…"), never "//host", "/\host" or other schemes. */
export function safeNextPath(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return null;
  try {
    const u = new URL(next, "https://same.origin");
    return u.origin === "https://same.origin" ? `${u.pathname}${u.search}${u.hash}` : null;
  } catch {
    return null;
  }
}

/** decodeURIComponent that never throws on a malformed "%" in a URL segment. */
export function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

const ITEM_STAGE: Record<LotStatus, string> = {
  open: "อยู่ที่จุดรับ รอรวมเป็นล็อตเพื่อส่งต่อ",
  sealed: "ปิดล็อตแล้ว รอรถขนส่งมารับ",
  in_transit: "กำลังเดินทางไปโรงงานรีไซเคิล",
  received: "ถึงโรงงานแล้ว รอแยกวัสดุ",
  completed: "แปรรูปเสร็จ วัสดุถูกนำกลับไปใช้ใหม่",
  cancelled: "ล็อตเดิมถูกยกเลิก",
};

/** Where an item is now. Items received before lots existed have no lot to follow. */
export function itemStage(lot: { status: LotStatus } | null): { status: LotStatus | null; message: string } {
  if (!lot) return { status: null, message: "รับเข้าก่อนเริ่มระบบติดตามล็อต จึงไม่มีข้อมูลเส้นทางของชิ้นนี้" };
  return { status: lot.status, message: ITEM_STAGE[lot.status] };
}

/** Counter submission body; the idempotency key stays the same across retries of one submission. */
export function intakeBody(
  memberCode: string,
  rows: {
    category_slug: string; condition: string; weight_kg: string; qty: string; scan_id?: string;
    observations?: { part: string; state: string; severity: number }[]; shots?: string[];
  }[],
  idempotencyKey: string,
) {
  return {
    member_code: memberCode,
    idempotency_key: idempotencyKey,
    items: rows.map((r) => ({
      category_slug: r.category_slug,
      condition: r.condition,
      weight_kg: parseFloat(r.weight_kg),
      qty: parseInt(r.qty, 10),
      scan_id: r.scan_id ?? null,
      // Staff-confirmed parts: the API re-scores them and decides the condition itself.
      ...(r.observations?.length ? { observations: r.observations, shots: r.shots ?? [] } : {}),
    })),
  };
}
