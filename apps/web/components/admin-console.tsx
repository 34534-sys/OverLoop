"use client";

import { lotStats, StatRow } from "./stat-row";
import { Bell, BrainCircuit, Building2, CircleCheck, Factory, MapPin, Package, Scale, TriangleAlert, Truck, Users as UsersIcon, Wrench, type LucideIcon } from "lucide-react";
import { StatusBadge } from "./lot-ui";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client-api";
import { formatDate, formatKg, nf } from "@/lib/format";
import { ROLE_LABEL, STAGE_LABEL, STATUS, STREAM } from "@/lib/lots";
import { PART_STATUS, type PartStatus, type PartView } from "@/lib/parts";
import type { DropPoint, LotFlag, LotStatus, LotSummary, Organization, Role, User } from "@/lib/types";
import { AdminDropPoints } from "./admin-drop-points";
import { RequireRole } from "./require-role";
import { TrainingReadiness } from "./training-readiness";

type Tab = "attention" | "outcomes" | "flags" | "lots" | "parts" | "points" | "orgs" | "users" | "ai";
type AttentionItem = { kind: "lot" | "device"; code: string; status: string; since: string };

export function AdminConsole() {
  return <RequireRole roles={["admin"]}>{(u) => <Console me={u} />}</RequireRole>;
}

function Console({ me }: { me: User }) {
  const [tab, setTab] = useState<Tab>("attention");
  const t = (id: Tab, label: string, Icon: LucideIcon) => (
    <button role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
      className={`inline-flex items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold ${tab === id ? "bg-surface text-brand-strong shadow-sm" : "text-muted hover:text-ink"}`}>
      <Icon size={16} aria-hidden /> {label}
    </button>
  );
  return (
    <div className="space-y-5">
      <Overview />
      <div role="tablist" className="flex gap-1 overflow-x-auto rounded-2xl bg-surface-2 p-1">
        {t("attention", "งานค้าง", Bell)}
        {t("outcomes", "ตรวจผลใช้ซ้ำ", CircleCheck)}
        {t("flags", "ตรวจน้ำหนัก", Scale)}
        {t("lots", "ล็อตทั้งหมด", Package)}
        {t("parts", "อะไหล่", Wrench)}
        {t("points", "จุดรับ", MapPin)}
        {t("orgs", "พาร์ทเนอร์", Building2)}
        {t("users", "ผู้ใช้และสิทธิ์", UsersIcon)}
        {t("ai", "ข้อมูลฝึก AI", BrainCircuit)}
      </div>
      {tab === "attention" && <Attention />}
      {tab === "outcomes" && <ReuseOutcomes />}
      {tab === "flags" && <Flags />}
      {tab === "lots" && <Lots />}
      {tab === "parts" && <Parts />}
      {tab === "points" && <AdminDropPoints />}
      {tab === "orgs" && <Orgs />}
      {tab === "users" && <Users me={me} />}
      {tab === "ai" && <TrainingReadiness />}
    </div>
  );
}

/** Registry header: how many lots are where, and how many need a weight review. */
function Overview() {
  const [lots, setLots] = useState<LotSummary[] | null>(null);
  const [attention, setAttention] = useState<number | null>(null);
  useEffect(() => {
    api<{ lots: LotSummary[] }>("/admin/lots").then((r) => setLots(r.lots)).catch(() => setLots([]));
    api<{ items: AttentionItem[] }>("/admin/attention").then((r) => setAttention(r.items.length)).catch(() => setAttention(null));
  }, []);
  if (!lots) return <div className="h-24 animate-pulse rounded-[14px] bg-surface-2" />;
  const st = lotStats(lots);
  return (
    <StatRow items={[
      { label: "ล็อตล่าสุด (100)", value: nf(st.total) },
      { label: "กำลังเดินทาง", value: nf(st.moving) },
      { label: "แปรรูปแล้ว", value: nf(st.done) },
      { label: "ต้องตรวจสอบ", value: nf(st.flagged), tone: st.flagged ? "warn" : undefined },
      { label: "งานค้างเกินเวลา", value: attention == null ? "–" : nf(attention), tone: attention ? "warn" : undefined },
    ]} />
  );
}

function Attention() {
  const [items, setItems] = useState<AttentionItem[] | null>(null);
  const [notifications, setNotifications] = useState(false);
  useEffect(() => {
    let off = false;
    const load = () => api<{ items: AttentionItem[] }>("/admin/attention").then((r) => {
      if (off) return;
      setItems(r.items);
      if ("Notification" in window && Notification.permission === "granted") {
        const seen = new Set(JSON.parse(sessionStorage.getItem("e-loop-attention-seen") || "[]") as string[]);
        const fresh = r.items.filter((i) => !seen.has(`${i.kind}:${i.code}`));
        if (fresh.length) new Notification("Over-Loop: มีงานค้างที่ต้องติดตาม", { body: `${fresh.length} รายการใหม่ในแดชบอร์ดแอดมิน` });
        sessionStorage.setItem("e-loop-attention-seen", JSON.stringify(r.items.map((i) => `${i.kind}:${i.code}`)));
      }
    }).catch(() => { if (!off) setItems([]); });
    void load();
    const timer = window.setInterval(load, 60_000);
    return () => { off = true; window.clearInterval(timer); };
  }, []);
  const message = (item: AttentionItem) => item.kind === "device" ? "ส่งต่อเครื่องแล้ว แต่พาร์ทเนอร์ยังไม่ยืนยันรับเกิน 24 ชั่วโมง"
    : item.status === "sealed" ? "ปิดล็อตแล้ว แต่ยังไม่มีรถรับเกิน 24 ชั่วโมง"
    : item.status === "in_transit" ? "อยู่ระหว่างขนส่งเกิน 48 ชั่วโมง"
    : "โรงงานรับแล้ว แต่ยังไม่บันทึกผลแปรรูปเกิน 72 ชั่วโมง";
  return <section className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-muted">รายการเกินเวลาติดตาม อัปเดตทุก 1 นาที ให้ตรวจสอบกับผู้รับผิดชอบตามรหัสป้าย</p>
      <button type="button" className="btn-ghost" onClick={async () => { if ("Notification" in window) setNotifications((await Notification.requestPermission()) === "granted"); }}>{notifications ? "เปิดแจ้งเตือนแล้ว" : "เปิดแจ้งเตือนบนเบราว์เซอร์"}</button></div>
    {items === null && <div className="h-24 animate-pulse rounded-2xl bg-surface-2" />}
    {items?.length === 0 && <p className="card p-5 text-sm text-muted">ไม่มีงานค้างเกินเวลาที่กำหนด</p>}
    <ul className="space-y-2">{items?.map((item) => <li key={`${item.kind}-${item.code}`} className="card flex flex-wrap items-center justify-between gap-3 p-4">
      <div><Link href={item.kind === "device" ? `/i/${item.code}` : `/t/${item.code}`} className="mono-code font-semibold text-brand">{item.code}</Link>
        <p className="text-sm">{message(item)}</p><p className="text-xs text-muted">เริ่มสถานะ {formatDate(item.since)}</p></div>
      <span className="badge-warn">ต้องติดตาม</span>
    </li>)}</ul>
  </section>;
}

type ReuseOutcome = { code: string; partner: string; outcome: string; evidence_ref: string; note: string; submitted_at: string; review_status: string; review_note: string };
function ReuseOutcomes() {
  const [status, setStatus] = useState("pending");
  const [items, setItems] = useState<ReuseOutcome[] | null>(null);
  const [reviewNote, setReviewNote] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => { let off = false; api<{ outcomes: ReuseOutcome[] }>(`/admin/reuse-outcomes?status=${status}`)
    .then((r) => { if (!off) setItems(r.outcomes); }).catch(() => { if (!off) setItems([]); }); return () => { off = true; }; }, [status, revision]);
  async function review(code: string, decision: "verified" | "rejected") {
    setError("");
    try { await api(`/admin/reuse-outcomes/${code}/review`, { method: "POST", body: JSON.stringify({ status: decision, note: reviewNote[code] || "" }) }); setRevision((x) => x + 1); }
    catch (e) { setError(errMsg(e)); }
  }
  const labels: Record<string, string> = { repaired: "ซ่อมแล้ว", reused: "นำกลับใช้ซ้ำ", donated: "บริจาคเพื่อใช้ซ้ำ", unrepairable: "ซ่อมไม่ได้" };
  return <section className="space-y-3">
    <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-muted">ตรวจเลขใบงานกับหลักฐานจริงก่อนยืนยันผล</p>
      <select className="input w-auto" value={status} onChange={(e) => { setItems(null); setStatus(e.target.value); }}><option value="pending">รอตรวจ</option><option value="verified">ยืนยันแล้ว</option><option value="rejected">ไม่ผ่าน</option></select></div>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {items === null && <div className="h-24 animate-pulse rounded-xl bg-surface-2" />}
    {items?.length === 0 && <p className="card p-5 text-sm text-muted">ไม่มีรายการในสถานะนี้</p>}
    <ul className="space-y-3">{items?.map((item) => <li key={item.code} className="card space-y-2 p-5 text-sm">
      <Link href={`/i/${item.code}`} className="mono-code font-semibold text-brand">{item.code}</Link>
      <p>{item.partner} · {labels[item.outcome]} · ส่งผล {formatDate(item.submitted_at)}</p>
      <p>หลักฐานอ้างอิง: <strong>{item.evidence_ref}</strong></p>
      {item.note && <p className="text-muted">{item.note}</p>}
      {status === "pending" && <><label className="block">หมายเหตุการตรวจ<input className="input mt-1" maxLength={300} value={reviewNote[item.code] || ""} onChange={(e) => setReviewNote((v) => ({ ...v, [item.code]: e.target.value }))} placeholder="จำเป็นเมื่อไม่ผ่าน" /></label>
        <div className="flex gap-2"><button className="btn-primary" onClick={() => review(item.code, "verified")}>ยืนยันผล</button><button className="btn-ghost" onClick={() => review(item.code, "rejected")}>ไม่ผ่าน</button></div></>}
      {item.review_note && <p className="text-muted">หมายเหตุ: {item.review_note}</p>}
    </li>)}</ul>
  </section>;
}

function errMsg(e: unknown, fallback = "ทำรายการไม่สำเร็จ") {
  return e instanceof ApiError ? e.message : fallback;
}

// ---- flags ----

function Flags() {
  const [status, setStatus] = useState<"open" | "resolved">("open");
  const [flags, setFlags] = useState<LotFlag[] | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let off = false;
    api<{ flags: LotFlag[] }>(`/admin/flags?status=${status}`).then((r) => { if (!off) setFlags(r.flags); }).catch(() => { if (!off) setFlags([]); });
    return () => { off = true; };
  }, [status, n]);

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">น้ำหนักที่ต่างเกินเกณฑ์ (±3% หรือ 0.5 kg) ระหว่างแต่ละช่วง ล็อตยังส่งต่อได้ แต่ต้องปิดเรื่องพร้อมเหตุผล</p>
        <select className="input w-auto py-2" value={status} onChange={(e) => { setFlags(null); setStatus(e.target.value as typeof status); }}>
          <option value="open">รอตรวจสอบ</option>
          <option value="resolved">ปิดแล้ว</option>
        </select>
      </div>
      {flags === null && <div className="h-32 animate-pulse rounded-2xl bg-surface-2" />}
      {flags?.length === 0 && <p className="card p-6 text-center text-sm text-muted">{status === "open" ? "ไม่มีเรื่องค้าง ทุกล็อตน้ำหนักตรงเกณฑ์" : "ยังไม่มีเรื่องที่ปิด"}</p>}
      {flags?.map((f) => <FlagCard key={f.id} f={f} onResolved={() => setN((x) => x + 1)} />)}
    </section>
  );
}

function FlagCard({ f, onResolved }: { f: LotFlag; onResolved: () => void }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="card space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/t/${f.lot_code}`} className="font-mono font-bold underline">{f.lot_code}</Link>
        <span className="text-xs text-muted">{formatDate(f.created_at)}</span>
      </div>
      <p className="text-sm">
        น้ำหนัก{STAGE_LABEL[f.stage]}: คาด <b>{formatKg(f.expected_kg)}</b> ได้จริง <b>{formatKg(f.actual_kg)}</b>{" "}
        <span className="font-bold text-danger">({f.diff_pct > 0 ? "+" : ""}{nf(f.diff_pct, 2)}%)</span>
      </p>
      {f.status === "resolved" ? (
        <p className="flex items-center gap-2 rounded-2xl bg-surface-2 p-3 text-sm"><CircleCheck size={16} className="text-brand" aria-hidden /> {f.resolution_note} <span className="text-xs text-muted">· {f.resolved_at && formatDate(f.resolved_at)}</span></p>
      ) : (
        <form className="flex flex-wrap gap-2" onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api(`/admin/flags/${f.id}/resolve`, { method: "POST", body: JSON.stringify({ note }) });
            onResolved();
          } catch (err) {
            setError(errMsg(err));
          } finally {
            setBusy(false);
          }
        }}>
          <input className="input min-w-56 flex-1" value={note} onChange={(e) => setNote(e.target.value)} placeholder="เหตุผล เช่น ความชื้นระเหย, ตาชั่งต่างรุ่น, ของหายระหว่างทาง" />
          <button className="btn-primary" disabled={busy || note.trim().length < 3}>ปิดเรื่อง</button>
          {error && <p className="w-full text-sm text-danger">{error}</p>}
        </form>
      )}
    </div>
  );
}

// ---- lots ----

function Lots() {
  const [status, setStatus] = useState<LotStatus | "">("");
  const [flagged, setFlagged] = useState(false);
  const [lots, setLots] = useState<LotSummary[] | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let off = false;
    const q = new URLSearchParams({ status, flagged: String(flagged) });
    api<{ lots: LotSummary[] }>(`/admin/lots?${q}`).then((r) => { if (!off) setLots(r.lots); }).catch(() => { if (!off) setLots([]); });
    return () => { off = true; };
  }, [status, flagged, n]);

  async function cancel(code: string) {
    const note = window.prompt(`เหตุผลที่ยกเลิกล็อต ${code} (ของในล็อตจะย้ายไปล็อตที่เปิดอยู่ของจุดเดิม)`);
    if (!note) return;
    try {
      await api(`/admin/lots/${code}/cancel`, { method: "POST", body: JSON.stringify({ note }) });
      setN((x) => x + 1);
    } catch (e) {
      window.alert(errMsg(e));
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <select className="input w-auto py-2" value={status} onChange={(e) => setStatus(e.target.value as LotStatus | "")}>
          <option value="">ทุกสถานะ</option>
          {(Object.keys(STATUS) as LotStatus[]).map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} /> เฉพาะที่มีปัญหาน้ำหนัก</label>
      </div>
      {lots === null && <div className="h-32 animate-pulse rounded-2xl bg-surface-2" />}
      {lots?.length === 0 && <p className="card p-6 text-center text-sm text-muted">ไม่พบล็อต</p>}
      {lots && lots.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-surface-2 text-left text-xs text-muted">
              <tr><th className="p-3">รหัส</th><th className="p-3">สถานะ</th><th className="p-3">จุดรับ</th><th className="p-3 text-right">รายการ / ปิด / รับ / โรงงาน (kg)</th><th className="p-3"></th></tr>
            </thead>
            <tbody>
              {lots.map((l) => (
                <tr key={l.code} className="border-t border-line">
                  <td className="p-3"><Link className="font-mono font-semibold underline" href={`/t/${l.code}`}>{l.code}</Link><div className="text-xs text-muted">สาย{STREAM[l.stream].label}</div></td>
                  <td className="p-3"><StatusBadge status={l.status} />{l.flagged && <TriangleAlert size={14} className="ml-1 inline text-danger" aria-label="น้ำหนักไม่ตรง" />}</td>
                  <td className="p-3">{l.drop_point_name}<div className="text-xs text-muted">{l.recycler_name ?? ""}</div></td>
                  <td className="p-3 text-right font-mono text-xs">{[l.items_kg, l.sealed_kg, l.pickup_kg, l.received_kg].map((v) => (v == null ? "–" : nf(v, 2))).join(" / ")}</td>
                  <td className="p-3 text-right">{(l.status === "open" || l.status === "sealed") && <button className="text-xs text-danger underline" onClick={() => cancel(l.code)}>ยกเลิก</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---- parts ----

/** Every harvested part across drop points, newest first. */
function Parts() {
  const [status, setStatus] = useState<PartStatus | "">("");
  const [parts, setParts] = useState<PartView[] | null>(null);
  useEffect(() => {
    let off = false;
    api<{ parts: PartView[] }>(`/admin/parts?status=${status}`).then((r) => { if (!off) setParts(r.parts); }).catch(() => { if (!off) setParts([]); });
    return () => { off = true; };
  }, [status]);
  return (
    <section className="space-y-3">
      <select className="input w-auto py-2" value={status} onChange={(e) => setStatus(e.target.value as PartStatus | "")} aria-label="สถานะ">
        <option value="">ทุกสถานะ</option>
        {(Object.keys(PART_STATUS) as PartStatus[]).map((s) => <option key={s} value={s}>{PART_STATUS[s].label}</option>)}
      </select>
      {parts === null && <div className="h-32 animate-pulse rounded-2xl bg-surface-2" />}
      {parts?.length === 0 && <p className="card p-6 text-center text-sm text-muted">ยังไม่มีชิ้นส่วน</p>}
      {parts && parts.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-surface-2 text-left text-xs text-muted">
              <tr><th className="p-3">รหัส</th><th className="p-3">ชิ้นส่วน</th><th className="p-3">สถานะ</th><th className="p-3">จุดรับ</th><th className="p-3">ร้านซ่อม</th></tr>
            </thead>
            <tbody>
              {parts.map((p) => (
                <tr key={p.code} className="border-t border-line">
                  <td className="p-3"><Link className="font-mono font-semibold underline" href={`/i/${p.code}`}>{p.code}</Link><div className="text-xs text-muted">จาก {p.source_code}</div></td>
                  <td className="p-3">{p.label}<div className="text-xs text-muted">{p.source_description}</div></td>
                  <td className="p-3"><span className={PART_STATUS[p.status].tone}>{PART_STATUS[p.status].label}</span></td>
                  <td className="p-3">{p.drop_point_name}<div className="text-xs text-muted">{formatDate(p.created_at)}</div></td>
                  <td className="p-3">{p.reserved_by ?? "–"}{p.used_note && <div className="text-xs text-muted">ใช้ซ่อม: {p.used_note}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// ---- organisations ----

function Orgs() {
  const [orgs, setOrgs] = useState<Organization[] | null>(null);
  const [form, setForm] = useState({ kind: "recycler", name: "", license_no: "", province: "", phone: "" });
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<{ organizations: Organization[] }>("/admin/organizations").then((r) => setOrgs(r.organizations)).catch(() => setOrgs([]));
  }, []);
  useEffect(load, [load]);

  return (
    <section className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <div className="space-y-2">
        {orgs === null && <div className="h-32 animate-pulse rounded-2xl bg-surface-2" />}
        {orgs?.map((o) => (
          <div key={o.id} className={`card flex flex-wrap items-center justify-between gap-3 p-4 ${o.active ? "" : "opacity-60"}`}>
            <div>
              <p className="font-semibold">{o.kind === "recycler" ? <Factory size={16} className="inline text-muted" aria-hidden /> : <Truck size={16} className="inline text-muted" aria-hidden />} {o.name}</p>
              <p className="text-xs text-muted">{ROLE_LABEL[o.kind]} · ใบอนุญาต {o.license_no || "–"} · {o.province || "–"} · {o.phone || "–"}</p>
            </div>
            <button className="btn-ghost text-xs" onClick={async () => {
              await api(`/admin/organizations/${o.id}`, { method: "PATCH", body: JSON.stringify({ active: !o.active }) }).catch(() => {});
              load();
            }}>{o.active ? "ปิดใช้งาน" : "เปิดใช้งาน"}</button>
          </div>
        ))}
      </div>
      <form className="card h-fit space-y-3 p-5" onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        try {
          await api("/admin/organizations", { method: "POST", body: JSON.stringify(form) });
          setForm({ ...form, name: "", license_no: "", province: "", phone: "" });
          load();
        } catch (err) {
          setError(errMsg(err));
        }
      }}>
        <h3 className="font-bold">เพิ่มพาร์ทเนอร์</h3>
        <select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
          <option value="recycler">โรงงานรีไซเคิล / กำจัด</option>
          <option value="transporter">ผู้ขนส่ง</option>
          <option value="repairer">ร้านซ่อม / Repair Café</option>
        </select>
        <input className="input" placeholder="ชื่อบริษัท" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        <input className="input" placeholder="เลขใบอนุญาต (เช่น รง.4 / ใบอนุญาตขนส่ง)" value={form.license_no} onChange={(e) => setForm({ ...form, license_no: e.target.value })} />
        <input className="input" placeholder="จังหวัด" value={form.province} onChange={(e) => setForm({ ...form, province: e.target.value })} />
        <input className="input" placeholder="เบอร์ติดต่อ" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
        {error && <p className="text-sm text-danger">{error}</p>}
        <button className="btn-primary w-full">เพิ่ม</button>
      </form>
    </section>
  );
}

// ---- users ----

function Users({ me }: { me: User }) {
  const [q, setQ] = useState("");
  const [u, setU] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [points, setPoints] = useState<DropPoint[]>([]);
  const [role, setRole] = useState<Role>("citizen");
  const [org, setOrg] = useState("");
  const [dp, setDp] = useState("");
  const needOrg = role === "transporter" || role === "recycler" || role === "repairer";

  useEffect(() => {
    api<{ organizations: Organization[] }>("/admin/organizations").then((r) => setOrgs(r.organizations)).catch(() => {});
    api<DropPoint[]>("/drop-points").then(setPoints).catch(() => {});
  }, []);

  async function find() {
    setError(null);
    setSaved(false);
    setU(null);
    try {
      const found = await api<User>(`/admin/users?q=${encodeURIComponent(q.trim())}`);
      setU(found);
      setRole(found.role);
      setOrg(found.org_id ?? "");
      setDp(found.staff_drop_point_id ?? "");
    } catch (e) {
      setError(errMsg(e, "ค้นหาไม่สำเร็จ"));
    }
  }

  async function save() {
    if (!u) return;
    setError(null);
    try {
      const body = { role, org_id: needOrg ? org : null, staff_drop_point_id: role === "staff" ? dp : null };
      setU(await api<User>(`/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify(body) }));
      setSaved(true);
    } catch (e) {
      setError(errMsg(e));
    }
  }

  return (
    <section className="max-w-xl space-y-4">
      <p className="text-sm text-muted">ให้ผู้ใช้เข้าสู่ระบบหนึ่งครั้งก่อน แล้วค้นหาด้วยอีเมลหรือเบอร์โทรเพื่อกำหนดบทบาท</p>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); find(); }}>
        <input className="input" placeholder="อีเมล หรือ เบอร์มือถือ" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn-primary">ค้นหา</button>
      </form>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      {u && (
        <div className="card space-y-3 p-5">
          <div>
            <p className="font-semibold">{u.display_name || "(ยังไม่ตั้งชื่อ)"} <span className="font-mono text-sm text-muted">{u.member_code}</span></p>
            <p className="text-xs text-muted">{[u.email, u.phone].filter(Boolean).join(" · ")} · ปัจจุบัน: {ROLE_LABEL[u.role]}</p>
          </div>
          <label className="block text-sm font-medium">บทบาท
            <select className="input mt-1" value={role} onChange={(e) => { setRole(e.target.value as Role); setSaved(false); }} disabled={u.id === me.id}>
              {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
          </label>
          {role === "staff" && (
            <label className="block text-sm font-medium">ประจำจุดรับ
              <select className="input mt-1" value={dp} onChange={(e) => setDp(e.target.value)}>
                <option value="">เลือกจุดรับ…</option>
                {points.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
          )}
          {needOrg && (
            <label className="block text-sm font-medium">สังกัด
              <select className="input mt-1" value={org} onChange={(e) => setOrg(e.target.value)}>
                <option value="">เลือกองค์กร…</option>
                {orgs.filter((o) => o.kind === role && o.active).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
            </label>
          )}
          {u.id === me.id && <p className="text-xs text-muted">เปลี่ยนสิทธิ์ของตัวเองไม่ได้</p>}
          <button className="btn-primary w-full" onClick={save} disabled={u.id === me.id || (role === "staff" && !dp) || (needOrg && !org)}>บันทึกสิทธิ์</button>
          {saved && <p className="text-sm text-brand-strong">บันทึกแล้ว ผู้ใช้จะเห็นเมนูใหม่เมื่อโหลดหน้าใหม่</p>}
        </div>
      )}
    </section>
  );
}
