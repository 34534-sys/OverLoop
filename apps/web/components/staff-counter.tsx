"use client";

import { Printer } from "lucide-react";
import { Camera, Check, CircleCheck, ClipboardCheck, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { api, ApiError } from "@/lib/client-api";
import { CONDITION_LABEL, formatDate, formatKg, nf } from "@/lib/format";
import { countTags, intakeBody } from "@/lib/lots";
import type { Category, Condition, Intake, IntakeResult, ScanResult, User } from "@/lib/types";
import { QrScanButton } from "./qr-scan";
import { CaptureWizard } from "./capture-wizard";
import { PartChecklist } from "./part-checklist";
import type { CaptureGuides, Observation } from "@/lib/integrity";

interface Row {
  key: number;
  category_slug: string;
  condition: Condition;
  weight_kg: string;
  qty: string;
  scan_id?: string;
  /** Confirmed part checklist; when set the server scores it and decides the condition. */
  observations?: Observation[];
  shots?: string[];
  /** Parts the AI was unsure about, and how many staff still have to confirm (saving waits for 0). */
  needs_check?: string[];
  pending?: number;
}

const MULT: Record<Condition, number> = { reusable: 1.2, repairable: 1.1, recycle: 1, hazardous: 1 };

/** Preview only — the server recalculates authoritatively. */
function previewPoints(cat: Category | undefined, r: Row) {
  const w = parseFloat(r.weight_kg);
  const q = parseInt(r.qty, 10);
  if (!cat || !(w > 0) || !(q > 0)) return 0;
  return Math.round((w * cat.points_per_kg + q * cat.points_per_item) * MULT[r.condition]);
}

let rowKey = 0;
const newRow = (slug = ""): Row => ({ key: ++rowKey, category_slug: slug, condition: "recycle", weight_kg: "", qty: "1" });

export function StaffCounter() {
  const { user, loading, refresh } = useAuth();
  const router = useRouter();
  const [cats, setCats] = useState<Category[]>([]);
  const [code, setCode] = useState("");
  const [member, setMember] = useState<User | null>(null);
  const [rows, setRows] = useState<Row[]>([newRow()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<IntakeResult | null>(null);
  const [recent, setRecent] = useState<Intake[]>([]);
  const [guides, setGuides] = useState<CaptureGuides | null>(null);
  const [submitKey, setSubmitKey] = useState(() => crypto.randomUUID());

  const isStaff = user?.role === "staff" || user?.role === "admin";

  useEffect(() => {
    if (!loading && !user) router.replace("/login?next=/staff");
  }, [loading, user, router]);

  const loadRecent = useCallback(() => {
    api<{ intakes: Intake[] }>("/staff/intakes").then((r) => setRecent(r.intakes)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!isStaff) return;
    api<Category[]>("/categories").then(setCats).catch(() => {});
    api<CaptureGuides>("/capture-guides").then(setGuides).catch(() => {});
    loadRecent();
  }, [isStaff, loadRecent]);

  async function lookup(c = code) {
    if (!c.trim()) return;
    setError(null);
    setMember(null);
    try {
      setMember(await api<User>(`/staff/members/${encodeURIComponent(c.trim())}`));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "ค้นหาไม่สำเร็จ");
    }
  }

  const update = (key: number, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const catBySlug = (s: string) => cats.find((c) => c.slug === s);
  const total = rows.reduce((s, r) => s + previewPoints(catBySlug(r.category_slug), r), 0);
  const totalKg = rows.reduce((s, r) => s + (parseFloat(r.weight_kg) || 0), 0);
  const tagCount = countTags(rows, cats);
  const unconfirmed = rows.reduce((n, r) => n + (r.pending ?? 0), 0);
  const ready = member && unconfirmed === 0 && rows.every((r) => r.category_slug && parseFloat(r.weight_kg) > 0 && parseInt(r.qty, 10) > 0);

  async function submit() {
    if (!member) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<IntakeResult>("/staff/intakes", {
        method: "POST",
        // Same key on every retry of this submission: the API returns the first receipt instead of double-crediting.
        body: JSON.stringify(intakeBody(member.member_code, rows, submitKey)),
      });
      setSubmitKey(crypto.randomUUID());
      setReceipt(res);
      setMember(null);
      setCode("");
      setRows([newRow()]);
      loadRecent();
      refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  if (loading || !user) return <div className="h-72 animate-pulse rounded-2xl bg-surface-2" />;
  if (!isStaff) {
    return (
      <div className="card space-y-3 p-6 text-center">
        <p className="font-semibold">หน้านี้สำหรับเจ้าหน้าที่จุดรับเท่านั้น</p>
        <Link href="/me" className="btn-primary">ไปที่บัตรสมาชิกของฉัน</Link>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="space-y-4">
        {receipt && (
          <div className="card flex flex-wrap items-center justify-between gap-3 border-brand bg-brand-soft/50 p-5" role="status">
            <div>
              <p className="flex items-center gap-2 text-lg font-semibold text-brand-strong"><CircleCheck size={22} aria-hidden /> บันทึกแล้ว — {receipt.member_name || receipt.member_code}</p>
              <p className="text-base">
                +{nf(receipt.total_points)} แต้ม · {formatKg(receipt.total_kg)} · CO₂e ประมาณ {formatKg(receipt.total_co2_kg)} · คงเหลือ {nf(receipt.balance_after)} แต้ม
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href={`/staff/intakes/${receipt.intake_id}/labels`} className="btn-primary"><Printer size={16} aria-hidden /> พิมพ์ป้าย {receipt.tags.length} ใบ</Link>
              <button className="btn-ghost" onClick={() => setReceipt(null)}>รับรายการถัดไป</button>
            </div>
          </div>
        )}

        <section aria-labelledby="step-member" className={`card space-y-4 p-5 ${member ? "" : "border-2 border-brand"}`}>
          <h2 id="step-member" className="flex items-center gap-3 text-xl font-bold"><StepNo n={1} done={!!member} /> สมาชิก</h2>
          {!member && (
            <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); lookup(); }}>
              <label className="block text-base font-semibold">
                รหัสสมาชิก
                <input className="input mt-1.5 min-h-14 font-mono text-xl uppercase" placeholder="เช่น EC-7K3P9Q" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
              </label>
              <div className="flex gap-2 *:flex-1">
                <QrScanButton ariaLabel="สแกน QR บัตรสมาชิก" label={<><Camera size={20} aria-hidden /> สแกน QR</>} onCode={(c) => { setCode(c); lookup(c); }} />
                <button className="btn-primary">ค้นหา</button>
              </div>
            </form>
          )}
          {member && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-brand-soft p-4">
              <div>
                <p className="text-lg font-semibold">{member.display_name || "สมาชิก"} <span className="font-mono text-base whitespace-nowrap text-muted">{member.member_code}</span></p>
                <p className="text-base text-muted">แต้มตอนนี้ {nf(member.points_balance)}{member.phone ? ` · โทร ${member.phone}` : ""}</p>
              </div>
              <button type="button" className="btn-ghost" onClick={() => setMember(null)}>เปลี่ยนคน</button>
            </div>
          )}
        </section>

        <section aria-labelledby="step-items" className={`card space-y-3 p-5 ${member ? "border-2 border-brand" : "opacity-50"}`} inert={!member}>
          <h2 id="step-items" className="flex items-center gap-3 text-xl font-bold"><StepNo n={2} /> ของที่รับ</h2>
          {rows.map((r, i) => (
            <ItemRow
              key={r.key}
              index={i}
              row={r}
              cats={cats}
              guides={guides}
              points={previewPoints(catBySlug(r.category_slug), r)}
              onChange={(p) => update(r.key, p)}
              onRemove={rows.length > 1 ? () => setRows((rs) => rs.filter((x) => x.key !== r.key)) : undefined}
            />
          ))}
          <button type="button" className="btn-ghost w-full" onClick={() => setRows((rs) => [...rs, newRow()])}>+ เพิ่มอีกชิ้น</button>
        </section>
      </div>

      <div className="space-y-4 lg:sticky lg:top-24 lg:self-start">
        <section aria-labelledby="step-confirm" className={`card space-y-3 border-2 p-5 ${ready ? "border-brand-strong" : "border-brand-strong/40"}`}>
          <h2 id="step-confirm" className="flex items-center gap-3 text-xl font-bold"><StepNo n={3} /> ยืนยัน</h2>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-base text-muted">{rows.length} รายการ · {formatKg(totalKg)} · ป้าย {tagCount} ใบ</p>
              <p className="text-[40px] leading-tight font-bold text-brand-strong">+{nf(total)} <span className="text-xl">แต้ม</span></p>
            </div>
            <button className="btn-primary btn-lg min-h-[60px] w-full" disabled={!ready || busy} onClick={submit}>
              {busy ? "กำลังบันทึก…" : "ยืนยันและให้แต้ม"}
            </button>
          </div>
          {unconfirmed > 0 && <p className="text-base font-semibold text-accent" role="status">ยืนยันชิ้นส่วนที่ AI ไม่แน่ใจก่อน ({unconfirmed} ชิ้นส่วน)</p>}
          {error && <p className="text-base text-danger" role="alert">{error}</p>}
        </section>

      <aside className="space-y-3">
        <h2 className="text-lg font-bold">รับล่าสุดที่จุดนี้</h2>
        {recent.length === 0 && <p className="text-base text-muted">ยังไม่มีรายการวันนี้</p>}
        {recent.map((i) => (
          <div key={i.id} className="card p-4 text-base">
            <div className="flex justify-between"><span className="font-semibold">{i.member_name || i.member_code}</span><span className="text-brand-strong">+{i.total_points}</span></div>
            <p className="text-sm text-muted">{formatDate(i.created_at)} · {formatKg(i.total_kg)} · {i.items.map((x) => x.category_name).join(", ")}</p>
            <Link href={`/staff/intakes/${i.id}/labels`} className="mt-1 inline-flex min-h-12 items-center gap-1.5 text-base font-medium text-brand"><Printer size={18} aria-hidden /> พิมพ์ป้ายซ้ำ</Link>
          </div>
        ))}
      </aside>
      </div>
    </div>
  );
}

function ItemRow({
  index, row, cats, guides, points, onChange, onRemove,
}: {
  index: number;
  row: Row;
  cats: Category[];
  guides: CaptureGuides | null;
  points: number;
  onChange: (p: Partial<Row>) => void;
  onRemove?: () => void;
}) {
  const [mode, setMode] = useState<null | "capture" | "ai" | "manual">(null);
  const [aiNote, setAiNote] = useState<string | null>(null);
  const rubric = guides?.categories[row.category_slug];
  const names = Object.fromEntries(cats.map((c) => [c.slug, c.name_th]));
  const onChecklist = useCallback(
    (observations: Observation[], scored: { condition: string }) =>
      onChange({ observations, condition: scored.condition as Condition }),
    [onChange],
  );
  const onPending = useCallback((pending: number) => onChange({ pending }), [onChange]);

  return (
    <div className="space-y-3 rounded-[12px] border border-line p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-base font-semibold">ชิ้นที่ {index + 1}</span>
        {onRemove && <button type="button" className="grid h-12 w-12 place-items-center rounded-xl text-muted hover:bg-danger-soft hover:text-danger" onClick={onRemove} aria-label={`ลบชิ้นที่ ${index + 1}`}><X size={22} aria-hidden /></button>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-ghost px-3" disabled={!guides} onClick={() => setMode("capture")}>
          <Sparkles size={18} aria-hidden /> AI ช่วยประเมิน
        </button>
        <button type="button" className="btn-ghost px-3" disabled={!rubric}
          title={rubric ? undefined : "เลือกประเภทก่อน"} onClick={() => { setAiNote(null); onChange({ needs_check: undefined, pending: 0 }); setMode("manual"); }}>
          <ClipboardCheck size={18} aria-hidden /> ประเมินเอง
        </button>
      </div>
      {aiNote && <p className="text-base text-brand">{aiNote}</p>}

      {mode === "capture" && guides && (
        <div className="fixed inset-0 z-50 grid place-items-end bg-black/50 sm:place-items-center sm:p-4" onClick={() => setMode(null)}>
          <div role="dialog" aria-modal="true" aria-label="AI ช่วยประเมิน" className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-t-[20px] bg-surface p-5 sm:rounded-[20px]"
            onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-lg font-semibold">AI ช่วยประเมิน · ชิ้นที่ {index + 1}</h3>
              <button type="button" className="grid h-12 w-12 place-items-center rounded-xl hover:bg-surface-2" onClick={() => setMode(null)} aria-label="ปิด"><X size={22} aria-hidden /></button>
            </div>
            <CaptureWizard guides={guides} categoryNames={names} initialCategory={row.category_slug}
              onResult={(r: ScanResult) => {
                onChange({ category_slug: r.category_slug, condition: r.condition, weight_kg: String(r.est_weight_kg), scan_id: r.id,
                  observations: r.observations, shots: r.shots_used, needs_check: r.needs_check, pending: r.needs_check?.length ?? 0 });
                setAiNote(`AI ประเมินแล้ว: ${r.integrity_score} คะแนน${r.provider.startsWith("mock") ? " (ผลจำลอง)" : ""} — ตรวจชิ้นส่วนด้านล่าง และชั่งน้ำหนักจริง`);
                setMode("ai");
              }} />
          </div>
        </div>
      )}

      {(mode === "ai" || mode === "manual") && rubric && (
        <PartChecklist key={`${mode}-${row.scan_id ?? ""}-${row.category_slug}`} category={row.category_slug} parts={rubric.parts}
          shots={mode === "ai" ? (row.shots ?? []) : rubric.shots.map((s) => s.id)}
          initial={mode === "ai" ? row.observations : undefined} needsCheck={mode === "ai" ? row.needs_check : undefined}
          onChange={onChecklist} onPendingChange={mode === "ai" ? onPending : undefined} />
      )}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-[2fr_1.4fr_1fr_0.8fr_auto] md:items-end">
        <label className="col-span-2 text-base font-semibold md:col-span-1">
          ประเภท
          <select className="input mt-1" value={row.category_slug} onChange={(e) => { setMode(null); onChange({ category_slug: e.target.value, observations: undefined, shots: undefined, scan_id: undefined, needs_check: undefined, pending: 0 }); }}>
            <option value="">เลือก…</option>
            {cats.map((c) => <option key={c.slug} value={c.slug}>{c.name_th}</option>)}
          </select>
        </label>
        <label className="col-span-2 text-base font-semibold md:col-span-1">
          สภาพ
          <select className="input mt-1" value={row.condition} disabled={!!row.observations?.length}
            title={row.observations?.length ? "สภาพกำหนดจากการตรวจชิ้นส่วน" : undefined}
            onChange={(e) => onChange({ condition: e.target.value as Condition })}>
            {(Object.keys(CONDITION_LABEL) as Condition[]).map((c) => <option key={c} value={c}>{CONDITION_LABEL[c].label}</option>)}
          </select>
        </label>
        <label className="text-base font-semibold">
          น้ำหนัก (kg)
          <input className="input mt-1" inputMode="decimal" value={row.weight_kg} onChange={(e) => onChange({ weight_kg: e.target.value })} placeholder="0.00" />
        </label>
        <label className="text-base font-semibold">
          จำนวน
          <input className="input mt-1" inputMode="numeric" value={row.qty} onChange={(e) => onChange({ qty: e.target.value })} />
        </label>
        <p className="col-span-2 text-right text-lg font-bold text-brand-strong md:col-span-1 md:pb-3">+{points}</p>
      </div>
    </div>
  );
}

/** Big numbered circle for the counter's three steps; a tick once the step is done. */
function StepNo({ n, done }: { n: number; done?: boolean }) {
  return (
    <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full text-lg font-bold ${done ? "bg-brand-soft text-brand-strong" : "bg-brand text-on-brand"}`} aria-hidden={done}>
      {done ? <Check size={22} aria-hidden /> : n}
      {done && <span className="sr-only">{n}</span>}
    </span>
  );
}
