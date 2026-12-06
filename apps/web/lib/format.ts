import type { Condition, Hours } from "./types";

export const CONDITION_LABEL: Record<Condition, { label: string; desc: string; tone: string }> = {
  reusable: { label: "ใช้ซ้ำได้", desc: "ยังใช้งานได้ บริจาคหรือขายต่อได้ (+20% แต้ม)", tone: "badge-good" },
  repairable: { label: "ซ่อมได้", desc: "เสียบางส่วน ซ่อมแล้วใช้ต่อได้ (+10% แต้ม)", tone: "badge-info" },
  recycle: { label: "รีไซเคิล", desc: "ใช้งานไม่ได้ ส่งแยกวัสดุ", tone: "badge-neutral" },
  hazardous: { label: "อันตราย", desc: "ต้องจัดการแยกเป็นพิเศษ", tone: "badge-danger" },
};

export const DAY_TH = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];

export function nf(n: number, digits = 0) {
  return n.toLocaleString("th-TH", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function formatKg(kg: number) {
  return kg >= 1000 ? `${nf(kg / 1000, 2)} ตัน` : `${nf(kg, kg < 10 ? 2 : 1)} kg`;
}

export function formatDate(iso: string) {
  return new Date(iso).toLocaleString("th-TH", { dateStyle: "medium", timeStyle: "short" });
}

/** Groups days with identical hours: "จันทร์–ศุกร์ 08:30–17:00". */
export function summarizeHours(hours: Hours[]): string[] {
  if (!hours.length) return ["โปรดติดต่อจุดรับ"];
  const sorted = [...hours].sort((a, b) => ((a.day + 6) % 7) - ((b.day + 6) % 7)); // Monday first
  const groups: { days: number[]; open: string; close: string }[] = [];
  for (const h of sorted) {
    const last = groups.at(-1);
    const prevDay = last?.days.at(-1);
    if (last && last.open === h.open && last.close === h.close && prevDay !== undefined && (prevDay + 1) % 7 === h.day) {
      last.days.push(h.day);
    } else {
      groups.push({ days: [h.day], open: h.open, close: h.close });
    }
  }
  return groups.map((g) => {
    const d = g.days.length > 1 ? `${DAY_TH[g.days[0]]}–${DAY_TH[g.days.at(-1)!]}` : DAY_TH[g.days[0]];
    return `${d} ${g.open}–${g.close} น.`;
  });
}

export function directionsUrl(lat: number, lng: number) {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}

const BKK_OFFSET_MS = 7 * 3600 * 1000; // Thailand has no daylight saving
const mins = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };

/** Plain-Thai opening status in Bangkok time: "เปิดอยู่ ถึง 17:00 น." or "เปิดอีกครั้ง เสาร์ 09:00 น.". */
export function openingStatus(hours: Hours[], openNow: boolean, now = new Date()): { open: boolean; label: string; inMinutes?: number } {
  const local = new Date(now.getTime() + BKK_OFFSET_MS);
  const today = local.getUTCDay();
  const nowMin = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (openNow) {
    const h = hours.find((x) => x.day === today);
    return { open: true, label: h ? `เปิดอยู่ ถึง ${h.close} น.` : "เปิดอยู่", inMinutes: 0 };
  }
  for (let d = 0; d <= 7; d++) {
    const day = (today + d) % 7;
    const h = hours.find((x) => x.day === day);
    if (!h || (d === 0 && mins(h.open) <= nowMin)) continue;
    return { open: false, label: `เปิดอีกครั้ง ${d === 0 ? "วันนี้" : DAY_TH[day]} ${h.open} น.`, inMinutes: d * 1440 + mins(h.open) - nowMin };
  }
  return { open: false, label: "ไม่มีเวลาเปิด โทรถามก่อนไป" };
}

export const opensOnWeekend = (hours: Hours[]) => hours.some((h) => h.day === 0 || h.day === 6);

/** Capacity in words instead of a percentage. */
export const loadLabel = (percent: number) => (percent >= 90 ? "ใกล้เต็ม โทรถามก่อนไป" : "ยังรับได้");

/** The closed drop point that opens first, for "nothing is open right now" messages. */
export function soonestOpening(points: { name: string; open_now: boolean; opening_hours: Hours[] }[], now = new Date()) {
  let best: { name: string; label: string; inMinutes: number } | null = null;
  for (const p of points) {
    if (p.open_now) continue;
    const s = openingStatus(p.opening_hours, false, now);
    if (s.inMinutes !== undefined && (!best || s.inMinutes < best.inMinutes)) best = { name: p.name, label: s.label, inMinutes: s.inMinutes };
  }
  return best && { name: best.name, label: best.label };
}
