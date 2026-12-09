import { intlLocale, type Locale, type T } from "./i18n";
import { FINDINGS, type CaseEvent, type CaseStatus, type FieldPayload, type Finding, type PublicOutcome, type PublicStage } from "./types";

/**
 * The outcome of an inspection as a reporter reads it: what was found, never who or which factory.
 * "" when there is no outcome yet.
 */
export function outcomeText(t: T, locale: Locale, outcome: PublicOutcome | undefined, findings: readonly Finding[] = []): string {
  if (!outcome) return "";
  if (outcome !== "found") return t(`status.outcome.${outcome}`);
  const items = FINDINGS.filter((f) => findings.includes(f)).map((f) => t(`status.findings.${f}`));
  const what = items.length === 0 ? t("status.somethingFound") : new Intl.ListFormat(intlLocale(locale), { type: "conjunction" }).format(items);
  return t("status.outcome.found", { what });
}

/** Reads a stored event payload; null when it is empty or not JSON. */
export function parsePayload<P>(payload: string | undefined): P | null {
  if (!payload) return null;
  try {
    return JSON.parse(payload) as P;
  } catch {
    return null;
  }
}

/** The stage and outcome a reporter would see now; mirrors the API's outcomeOf. */
export function publicOutcome(status: CaseStatus, lastField: FieldPayload | null): { stage: PublicStage; outcome: PublicOutcome; findings: Finding[] } {
  if (status === "open") return { stage: "received", outcome: "", findings: [] };
  if (status === "inspecting") return { stage: "inspecting", outcome: lastField?.result === "need_follow_up" ? "follow_up" : "", findings: [] };
  if (lastField?.result === "found") return { stage: "done", outcome: "found", findings: lastField.findings ?? [] };
  if (lastField?.result === "not_found") return { stage: "done", outcome: "not_found", findings: [] };
  if (status === "found" || status === "not_found") return { stage: "done", outcome: status, findings: [] };
  return { stage: "done", outcome: "closed", findings: [] };
}

/** The latest on-site record in a case history, if any. */
export function lastFieldRecord(events: CaseEvent[]): FieldPayload | null {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].kind === "field") return parsePayload<FieldPayload>(events[i].payload);
  }
  return null;
}
