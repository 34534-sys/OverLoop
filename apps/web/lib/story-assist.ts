// "เล่าเหตุการณ์": turns the AI helper's answer into suggestions the reporter checks and edits.
// Nothing here sends a report; the reporter always presses ส่งเรื่อง themselves.

export type ReportKind = "burning" | "dumping" | "truck" | "smell";
const KINDS: ReportKind[] = ["burning", "dumping", "truck", "smell"];

export type DetailField = "place_text" | "when_text" | "plate" | "smell_or_colour";
export const DETAIL_FIELDS: { id: DetailField; label: string; placeholder: string }[] = [
  { id: "place_text", label: "สถานที่", placeholder: "เช่น ข้างคลองหลังวัด" },
  { id: "when_text", label: "เวลา", placeholder: "เช่น เมื่อคืนตีสอง" },
  { id: "plate", label: "ทะเบียนรถ", placeholder: "ถ้าเห็น" },
  { id: "smell_or_colour", label: "กลิ่นหรือสี", placeholder: "เช่น ควันดำ กลิ่นยางไหม้" },
];

export type Details = Record<DetailField, string>;
export const EMPTY_DETAILS: Details = { place_text: "", when_text: "", plate: "", smell_or_colour: "" };

/** What POST /reports/extract returns under "suggestion". */
export type Suggestion = {
  kind: string | null;
  place_text: string;
  when_text: string;
  plate: string;
  smell_or_colour: string;
  summary_th: string;
  unsure: string[];
};

export type AssistState = {
  kind: ReportKind | null;
  details: Details;
  /** Fields the AI filled that the reporter has not touched yet: shown as "AI ช่วยกรอก โปรดตรวจ". */
  suggested: Set<"kind" | DetailField>;
  unsure: Set<string>;
};

const isKind = (k: unknown): k is ReportKind => typeof k === "string" && (KINDS as string[]).includes(k);

/**
 * Applies a suggestion without overriding the reporter: a kind they already picked stays,
 * and a detail they already typed stays. Only filled fields are marked as suggested.
 */
export function applySuggestion(state: AssistState, s: Suggestion): AssistState {
  const suggested = new Set(state.suggested);
  let kind = state.kind;
  if (kind === null && isKind(s.kind)) {
    kind = s.kind;
    suggested.add("kind");
  }
  const details = { ...state.details };
  for (const { id } of DETAIL_FIELDS) {
    const v = typeof s[id] === "string" ? s[id].trim().slice(0, 120) : "";
    if (v && !details[id].trim()) {
      details[id] = v;
      suggested.add(id);
    }
  }
  return { kind, details, suggested, unsure: new Set(Array.isArray(s.unsure) ? s.unsure : []) };
}

/** The reporter changed a field: it is theirs now, so the AI highlight goes away. */
export function touch(state: AssistState, field: "kind" | DetailField): AssistState {
  if (!state.suggested.has(field)) return state;
  const suggested = new Set(state.suggested);
  suggested.delete(field);
  return { ...state, suggested };
}

export const MAX_STORY = 1000;

/** The text saved with the report: the story as edited, plus the checked details it lacks. */
export function composeStory(story: string, details: Details): string {
  const base = story.trim();
  const lines = DETAIL_FIELDS
    .map(({ id, label }) => [label, details[id].trim()] as const)
    .filter(([, v]) => v && !base.includes(v))
    .map(([label, v]) => `${label}: ${v}`);
  return [base, ...lines].filter(Boolean).join("\n").slice(0, MAX_STORY);
}
