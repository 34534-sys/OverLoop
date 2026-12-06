// Device integrity: shapes returned by the API and small helpers shared by the scan page and the counter.

export type PartState = "ok" | "damaged" | "missing" | "unseen";
export type Route = "reuse" | "repair" | "harvest" | "recycle" | "hazardous";

export interface Observation {
  part: string;
  state: PartState;
  severity: number;
  evidence?: string;
  confidence?: number;
  shot?: string;
}

export interface CaptureShot {
  id: string;
  label_th: string;
  hint_th: string;
  required: boolean;
}

export interface RubricPart {
  id: string;
  label_th: string;
  weight: number;
  salvageable: boolean;
  stores_data?: boolean;
}

export interface CaptureGuides {
  version: string;
  categories: Record<string, { shots: CaptureShot[]; parts: RubricPart[] }>;
}

export interface Explanation {
  part: string;
  text: string;
  points: number;
}

/** The rubric result (from /scans or /assess/score). */
export interface IntegrityResultData {
  integrity_score: number;
  grade: string;
  route: Route;
  completeness: number;
  needs_more_shots: string[];
  salvageable_parts: string[];
  explanation: Explanation[];
  hazards: string[];
  observations?: Observation[];
  condition?: string;
  /** Parts the AI saw as damaged/missing with low confidence: not deducted (state "unseen"), staff check them. */
  needs_check?: string[];
}

export const ROUTE_LABEL: Record<Route, { label: string; desc: string; tone: string }> = {
  reuse: { label: "ใช้ต่อได้", desc: "สภาพดี บริจาคหรือขายต่อให้คนอื่นใช้ได้", tone: "badge-good" },
  repair: { label: "ซ่อมได้", desc: "เสียบางส่วน ส่งร้านซ่อมแล้วใช้ต่อได้", tone: "badge-info" },
  harvest: { label: "ถอดชิ้นส่วน", desc: "ตัวเครื่องเสียหายมาก แต่ยังมีชิ้นส่วนที่ถอดไปซ่อมเครื่องอื่นได้", tone: "badge-warn" },
  recycle: { label: "รีไซเคิล", desc: "ส่งแยกวัสดุ ทองแดง อะลูมิเนียม พลาสติก กลับไปผลิตใหม่", tone: "badge-neutral" },
  hazardous: { label: "ของเสียอันตราย", desc: "ต้องส่งกำจัดแบบพิเศษ ห้ามทิ้งรวมกับขยะทั่วไป", tone: "badge-danger" },
};

export const MAX_SHOTS = 4;

export function missingRequired(taken: string[], shots: CaptureShot[]): string[] {
  return shots.filter((s) => s.required && !taken.includes(s.id)).map((s) => s.id);
}

/** Ready to assess: every required shot taken and no more than four photos. */
export function canAssess(taken: string[], shots: CaptureShot[]): boolean {
  return taken.length > 0 && taken.length <= MAX_SHOTS && missingRequired(taken, shots).length === 0;
}
