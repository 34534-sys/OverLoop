// "อ่านใบกำกับ/ใบอนุญาต": AI reads a manifest or licence photo into fields the user checks and
// edits. Only what the user confirms is cross-checked; the photo is never stored.
// Labels, hints and messages live in the dictionaries (doc.*); pass t for English, Thai otherwise.
import { tTh, type T } from "./i18n";

export type DocType = "manifest" | "licence" | "other";
export const DOC_TYPES: DocType[] = ["manifest", "licence", "other"];

export type DocPath =
  | "facility_reg" | "waste_code" | "weight_kg"
  | "generator.name" | "generator.reg" | "transporter.name" | "transporter.reg" | "receiver.name" | "receiver.reg"
  | "date";

/** key: the field's name in the dictionaries (doc.fields.* / doc.hints.*), since paths contain dots. */
export const DOC_FIELDS: { id: DocPath; key: DocKey; mono?: boolean; numeric?: boolean }[] = [
  { id: "facility_reg", key: "facility_reg", mono: true },
  { id: "waste_code", key: "waste_code", mono: true },
  { id: "weight_kg", key: "weight_kg", numeric: true },
  { id: "generator.name", key: "generator_name" },
  { id: "generator.reg", key: "generator_reg", mono: true },
  { id: "transporter.name", key: "transporter_name" },
  { id: "transporter.reg", key: "transporter_reg", mono: true },
  { id: "receiver.name", key: "receiver_name" },
  { id: "receiver.reg", key: "receiver_reg", mono: true },
  { id: "date", key: "date", mono: true },
];
export type DocKey = "facility_reg" | "waste_code" | "weight_kg" | "generator_name" | "generator_reg" | "transporter_name"
  | "transporter_reg" | "receiver_name" | "receiver_reg" | "date";

type Party = { name: string | null; reg: string | null };
/** The fields POST /docs/extract returns (under "reading") and /docs/confirm takes. */
export type DocFields = {
  doc_type: DocType;
  facility_reg: string | null;
  waste_code: string | null;
  weight_kg: number | null;
  generator: Party;
  transporter: Party;
  receiver: Party;
  date: string | null;
};
export type DocReading = DocFields & { unsure: string[] };
export type DocFinding = { code: string; message_th: string; signal: boolean };
export type ConfirmResult = { check_id: string; findings: DocFinding[]; checked: string[] };

export type DocForm = {
  docType: DocType;
  values: Record<DocPath, string>;
  /** Filled by AI and not yet touched by the user: shown as "AI อ่านให้ โปรดตรวจ". */
  suggested: Set<DocPath | "doc_type">;
  unsure: Set<string>;
};

export function emptyForm(prefill: Partial<Record<DocPath, string>> = {}): DocForm {
  const values = Object.fromEntries(DOC_FIELDS.map(({ id }) => [id, prefill[id] ?? ""])) as Record<DocPath, string>;
  return { docType: "manifest", values, suggested: new Set(), unsure: new Set() };
}

function readPath(r: DocFields, p: DocPath): string {
  const [a, b] = p.split(".") as [keyof DocFields, "name" | "reg" | undefined];
  const v = b ? (r[a] as Party | null)?.[b] : r[a];
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

/**
 * Applies what the AI read. Something the user already typed stays theirs; only fields the AI
 * actually filled are marked for checking.
 */
export function applyReading(form: DocForm, r: DocReading): DocForm {
  const values = { ...form.values };
  const suggested = new Set(form.suggested);
  for (const { id } of DOC_FIELDS) {
    const v = readPath(r, id);
    if (v && !values[id].trim()) {
      values[id] = v;
      suggested.add(id);
    }
  }
  let docType = form.docType;
  if (DOC_TYPES.includes(r.doc_type)) {
    docType = r.doc_type;
    suggested.add("doc_type");
  }
  return { docType, values, suggested, unsure: new Set(Array.isArray(r.unsure) ? r.unsure : []) };
}

/** The user edited a field: it is theirs now, so the AI and unsure marks go away. */
export function editField(form: DocForm, id: DocPath | "doc_type", value: string): DocForm {
  const suggested = new Set(form.suggested);
  suggested.delete(id);
  const unsure = new Set(form.unsure);
  unsure.delete(id);
  if (id === "doc_type") return { ...form, docType: value as DocType, suggested, unsure };
  return { ...form, values: { ...form.values, [id]: value }, suggested, unsure };
}

const thaiDigits = (s: string) => s.replace(/[๐-๙]/g, (d) => String("๐๑๒๓๔๕๖๗๘๙".indexOf(d)));
const REG_NEW = /^\d{14}$/;
const REG_OLD = /^[ก-ฮ]{0,3}\.?\d{1,3}(\(\d+\))?(-\d{1,3})?-\d{1,4}\/\d{2,4}-?[ก-๙.]{0,6}$/;

/** Same rules as the server (normalizeReg): 14 digits, spaces/dashes allowed, or the old form. */
export function validReg(s: string): boolean {
  const t = thaiDigits(s.trim());
  return REG_NEW.test(t.replace(/[\s.-]/g, "")) || REG_OLD.test(t.replace(/\s+/g, ""));
}

/** Messages for fields the server would refuse, so the user can fix them before ยืนยัน. */
export function validate(form: DocForm, t: T = tTh): Partial<Record<DocPath, string>> {
  const v = form.values;
  const errors: Partial<Record<DocPath, string>> = {};
  for (const id of ["facility_reg", "generator.reg", "transporter.reg", "receiver.reg"] as const) {
    if (v[id].trim() && !validReg(v[id])) errors[id] = t("doc.errReg");
  }
  if (v.waste_code.trim() && !/^\d{6}\*?$/.test(thaiDigits(v.waste_code).replace(/[\s.-]/g, ""))) errors.waste_code = t("doc.errWasteCode");
  if (v.weight_kg.trim()) {
    const w = Number(thaiDigits(v.weight_kg).replace(/,/g, ""));
    if (!(w > 0 && w <= 1_000_000)) errors.weight_kg = t("doc.errWeight");
  }
  if (v.date.trim()) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(thaiDigits(v.date.trim()));
    const d = m ? new Date(`${m[0]}T00:00:00Z`) : null;
    if (!m || !d || isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== m[0] || Number(m[1]) > 2400) {
      errors.date = t("doc.errDate");
    }
  }
  return errors;
}

const orNull = (s: string) => (s.trim() ? s.trim() : null);

/** The body for POST /docs/confirm: empty fields are null, never guessed. */
export function toConfirmBody(form: DocForm, imageSha256: string | null) {
  const v = form.values;
  const w = v.weight_kg.trim() ? Number(thaiDigits(v.weight_kg).replace(/,/g, "")) : null;
  const fields: DocFields = {
    doc_type: form.docType,
    facility_reg: orNull(v.facility_reg),
    waste_code: orNull(v.waste_code),
    weight_kg: w,
    generator: { name: orNull(v["generator.name"]), reg: orNull(v["generator.reg"]) },
    transporter: { name: orNull(v["transporter.name"]), reg: orNull(v["transporter.reg"]) },
    receiver: { name: orNull(v["receiver.name"]), reg: orNull(v["receiver.reg"]) },
    date: orNull(thaiDigits(v.date)),
  };
  return {
    fields,
    ...(imageSha256 ? { image_sha256: imageSha256 } : {}),
  };
}

/** Something worth checking was entered (otherwise ยืนยัน stays off). */
export function hasCheckable(form: DocForm): boolean {
  const v = form.values;
  return Boolean(v.facility_reg.trim() || v["receiver.reg"].trim());
}

export function findingsSummary(r: ConfirmResult, t: T = tTh): string {
  if (r.findings.length === 0) return t("doc.noMismatch");
  const sent = r.findings.filter((f) => f.signal).length;
  return t("doc.mismatches", { n: r.findings.length }) + (sent ? t("doc.sentAsSignals", { n: sent }) : "");
}
