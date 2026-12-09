"use client";

import { useRef, useState } from "react";
import { Camera, CircleCheck, FileSearch, Sparkles, TriangleAlert } from "lucide-react";
import { api } from "@/lib/client-api";
import { useT } from "@/lib/i18n/client";
import { errorText } from "@/lib/i18n/errors";
import { compressImage } from "@/lib/image";
import {
  DOC_FIELDS, DOC_TYPES, applyReading, editField, emptyForm, findingsSummary, hasCheckable, toConfirmBody, validate,
  type ConfirmResult, type DocForm, type DocPath, type DocReading,
} from "@/lib/doc-reader";

function toDataURL(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

/**
 * "อ่านใบกำกับ/ใบอนุญาต": photo → AI reads the fields → the user checks and edits → ยืนยัน →
 * the server cross-checks with the DIW facility register. Typing by hand always works.
 */
export function DocCheckPanel({ prefill, title }: {
  prefill?: Partial<Record<DocPath, string>>;
  title?: string;
}) {
  const t = useT();
  const [form, setForm] = useState<DocForm>(() => emptyForm(prefill));
  const [sha, setSha] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ConfirmResult | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const errors = validate(form, t);
  const invalid = Object.keys(errors).length > 0;

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    setNote(null);
    setError(null);
    setResult(null);
    try {
      const photo = await toDataURL(await compressImage(file));
      const res = await api<{ reading: DocReading; image_sha256: string }>("/docs/extract", { method: "POST", body: JSON.stringify({ photo }) });
      setForm((f) => applyReading(f, res.reading));
      setSha(res.image_sha256);
      setNote(t("doc.aiRead"));
    } catch (e) {
      setNote(errorText(e, t, "doc.aiDown", true));
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await api<ConfirmResult>("/docs/confirm", { method: "POST", body: JSON.stringify(toConfirmBody(form, sha)) }));
    } catch (e) {
      setError(errorText(e, t, "doc.checkFailed", true));
    } finally {
      setBusy(false);
    }
  };

  const mark = (id: DocPath | "doc_type") => {
    if (form.unsure.has(id)) return <span className="ml-1 rounded-full bg-signal-soft px-2 py-0.5 text-xs font-semibold text-signal-strong">{t("doc.unsure")}</span>;
    if (form.suggested.has(id)) return <span className="ml-1 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand-strong">{t("doc.suggested")}</span>;
    return null;
  };
  const ring = (id: DocPath | "doc_type") => form.unsure.has(id) ? " ring-2 ring-signal" : form.suggested.has(id) ? " ring-2 ring-brand/50" : "";

  return (
    <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4 print:hidden" aria-labelledby="doc-check-title">
      <h2 id="doc-check-title" className="flex items-center gap-2 text-lg font-bold"><FileSearch size={20} className="text-brand" aria-hidden />{title ?? t("doc.title")}</h2>
      <p className="text-sm text-muted">{t("doc.intro")}</p>
      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" className="sr-only" id="doc-photo"
        aria-label={t("doc.photoLabel")} onChange={(e) => void onPhoto(e.target.files?.[0])} />
      <button type="button" className="btn-secondary w-full" disabled={reading} onClick={() => fileRef.current?.click()}>
        {reading ? <><Sparkles size={18} aria-hidden />{t("doc.reading")}</> : <><Camera size={18} aria-hidden />{t("doc.photo")}</>}
      </button>
      {note && <p role="status" className="rounded-[12px] bg-surface-2 p-3 text-sm text-muted">{note}</p>}

      <label className="block text-sm font-medium">{t("doc.docType")}{mark("doc_type")}
        <select className={`input mt-1${ring("doc_type")}`} value={form.docType} onChange={(e) => setForm((f) => editField(f, "doc_type", e.target.value))}>
          {DOC_TYPES.map((id) => <option key={id} value={id}>{t(`doc.types.${id}`)}</option>)}
        </select>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        {DOC_FIELDS.map((d) => (
          <label key={d.id} className="block text-sm font-medium">{t(`doc.fields.${d.key}`)}{mark(d.id)}
            <input className={`input mt-1${d.mono ? " font-mono" : ""}${ring(d.id)}`} value={form.values[d.id]} placeholder={t(`doc.hints.${d.key}`)}
              inputMode={d.numeric ? "decimal" : undefined} aria-invalid={errors[d.id] ? true : undefined}
              onChange={(e) => setForm((f) => editField(f, d.id, e.target.value))} />
            {errors[d.id] && <span className="mt-1 block text-xs text-danger">{errors[d.id]}</span>}
          </label>
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <button type="button" className="btn-primary w-full" disabled={busy || reading || invalid || !hasCheckable(form)} onClick={() => void confirm()}>
        {busy ? t("doc.checking") : t("doc.confirm")}
      </button>

      {result && (
        <div role="status" className="space-y-2">
          <p className={`flex items-center gap-2 rounded-[12px] p-3 text-sm font-semibold ${result.findings.length ? "bg-danger-soft text-danger" : "bg-success-soft text-success"}`}>
            {result.findings.length ? <TriangleAlert size={18} aria-hidden /> : <CircleCheck size={18} aria-hidden />}{findingsSummary(result, t)}
          </p>
          {result.findings.length > 0 && (
            <ul className="space-y-1 text-sm">{result.findings.map((f) => <li key={f.code} className="rounded-[10px] border border-line p-2">{f.message_th}</li>)}</ul>
          )}
          {result.checked.length > 0 && <p className="text-xs text-muted">{t("doc.checked", { list: result.checked.join(" · ") })}</p>}
          <p className="text-xs text-muted">{t("doc.notVerdict")}</p>
        </div>
      )}
    </section>
  );
}
