"use client";

import { useCallback, useEffect, useState } from "react";
import { LocateFixed, MapPin, Wrench } from "lucide-react";
import { api, ApiError } from "@/lib/client-api";
import { formatDate, nf } from "@/lib/format";
import { getPosition } from "@/lib/lots";
import { formatItemCode } from "@/lib/lots";
import { PART_STATUS, type PartView } from "@/lib/parts";
import type { Category } from "@/lib/types";
import { CategoryTile } from "./icons";
import { RequireRole } from "./require-role";
import { StatRow } from "./stat-row";
import { Tabs } from "./tabs";

type ReuseDevice = { code: string; description: string; partner: string; handed_over_at: string; received_at: string | null; outcome: string | null; review_status: string | null };

function OutcomeForm({ code, onDone }: { code: string; onDone: () => void }) {
  const [outcome, setOutcome] = useState("repaired");
  const [evidence, setEvidence] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try { await api(`/devices/${code}/outcome`, { method: "POST", body: JSON.stringify({ outcome, evidence_ref: evidence, note }) }); onDone(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ"); }
    finally { setBusy(false); }
  }
  return <form className="grid gap-2 border-t border-line pt-3" onSubmit={submit}>
    <label>ผลการจัดการ<select className="input mt-1" value={outcome} onChange={(e) => setOutcome(e.target.value)}><option value="repaired">ซ่อมแล้ว</option><option value="reused">นำกลับใช้ซ้ำ</option><option value="donated">บริจาคเพื่อใช้ซ้ำ</option><option value="unrepairable">ซ่อมไม่ได้</option></select></label>
    <label>เลขใบงานหรือหลักฐานอ้างอิง<input className="input mt-1" required minLength={3} maxLength={120} value={evidence} onChange={(e) => setEvidence(e.target.value)} /></label>
    <label>รายละเอียดเพิ่มเติม<textarea className="input mt-1" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
    <p className="text-xs text-muted">แอดมินจะตรวจหลักฐานก่อนแสดงผลต่อสาธารณะและนับเป็นผลลัพธ์การใช้ซ้ำ</p>
    {error && <p role="alert" className="text-danger">{error}</p>}
    <button className="btn-primary" disabled={busy}>ส่งผลให้แอดมินตรวจ</button>
  </form>;
}

/** "Used in a repair": a short note is required; the original sender gets bonus points. */
export function UsedForm({ code, onDone }: { code: string; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit() {
    const n = note.trim();
    if (n.length < 3) {
      setError("บอกสั้นๆ ว่าใช้ซ่อมอะไร อย่างน้อย 3 ตัวอักษร");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api(`/parts/${code}/used`, { method: "POST", body: JSON.stringify({ note: n }) });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2">
      <label className="block text-sm font-medium">ใช้ซ่อมอะไร
        <input className="input mt-1" value={note} onChange={(e) => { setNote(e.target.value); setError(null); }} placeholder="เช่น เปลี่ยนจอโทรศัพท์ของลูกค้า" />
      </label>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <button type="button" className="btn-primary w-full" disabled={busy} onClick={submit}>ยืนยันใช้ซ่อมแล้ว</button>
    </div>
  );
}

export function PartsDesk() {
  return <RequireRole roles={["repairer", "admin"]}>{(u) => <Desk canReserve={u.role === "repairer"} />}</RequireRole>;
}

function Desk({ canReserve }: { canReserve: boolean }) {
  const [cats, setCats] = useState<Category[]>([]);
  const [category, setCategory] = useState("");
  const [near, setNear] = useState<{ lat: number; lng: number } | null>(null);
  const [available, setAvailable] = useState<PartView[] | null>(null);
  const [mine, setMine] = useState<PartView[]>([]);
  const [devices, setDevices] = useState<ReuseDevice[]>([]);
  const [n, setN] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const reload = useCallback(() => setN((x) => x + 1), []);

  useEffect(() => { api<Category[]>("/categories").then(setCats).catch(() => {}); }, []);
  useEffect(() => {
    let off = false;
    const q = new URLSearchParams({ category });
    if (near) { q.set("lat", String(near.lat)); q.set("lng", String(near.lng)); }
    api<{ parts: PartView[] }>(`/parts?${q}`).then((r) => { if (!off) setAvailable(r.parts); }).catch(() => { if (!off) setAvailable([]); });
    if (canReserve) {
      api<{ parts: PartView[] }>("/parts/mine").then((r) => { if (!off) setMine(r.parts); }).catch(() => {});
      api<{ devices: ReuseDevice[] }>("/devices/mine").then((r) => { if (!off) setDevices(r.devices); }).catch(() => {});
    }
    return () => { off = true; };
  }, [category, near, n, canReserve]);

  async function act(code: string, action: "reserve" | "release") {
    setMsg(null);
    try {
      await api(`/parts/${code}/${action}`, { method: "POST" });
      setMsg(action === "reserve" ? "จองแล้ว — ไปรับที่จุดรับภายใน 3 วัน และแสดงรหัสนี้กับเจ้าหน้าที่" : "ยกเลิกการจองแล้ว");
      reload();
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "ทำรายการไม่สำเร็จ");
    }
  }

  async function receiveDevice(code: string) {
    setMsg(null);
    try {
      await api(`/devices/${code}/receive`, { method: "POST" });
      setMsg(`ยืนยันรับเครื่อง ${formatItemCode(code)} แล้ว`);
      reload();
    } catch (e) {
      setMsg(e instanceof ApiError ? e.message : "ยืนยันรับเครื่องไม่สำเร็จ");
    }
  }

  const names = Object.fromEntries(cats.map((c) => [c.slug, c.name_th]));
  const card = (p: PartView, action?: React.ReactNode) => (
    <li key={p.code} className="card space-y-3 p-4">
      <div className="flex items-start gap-3">
        <CategoryTile slug={p.category_slug} size={44} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{p.label}</p>
          <p className="truncate text-xs text-muted">จาก {[...new Set([p.source_description, names[p.category_slug] ?? p.category_slug])].join(" · ")}</p>
          <p className="mono-code text-xs text-muted">{formatItemCode(p.code)}</p>
        </div>
        <span className={PART_STATUS[p.status].tone}>{PART_STATUS[p.status].label}</span>
      </div>
      <p className="flex items-center gap-1.5 text-xs text-muted"><MapPin size={13} aria-hidden /> {p.drop_point_name}
        {p.distance_km != null && ` · ${nf(p.distance_km, 1)} km`}
        {p.status === "reserved" && p.reserve_expires_at && ` · รับภายใน ${formatDate(p.reserve_expires_at)}`}</p>
      {p.stores_data && p.wipe_method && <p className="text-xs text-brand">ล้างข้อมูลแล้ว ({p.wipe_method === "secure_erase" ? "secure erase" : "รีเซ็ตโรงงาน"})</p>}
      {action}
    </li>
  );

  const reserved = mine.filter((p) => p.status === "reserved");
  const handed = mine.filter((p) => p.status === "handed_over");
  const used = mine.filter((p) => p.status === "used");

  return (
    <div className="space-y-5">
      <StatRow items={[
        { label: "พร้อมให้จอง", value: available ? nf(available.length) : "–" },
        { label: "ที่ฉันจอง", value: nf(reserved.length) },
        { label: "รับแล้ว รอใช้", value: nf(handed.length) },
        { label: "ใช้ซ่อมแล้ว", value: nf(used.length) },
      ]} />
      {msg && <p className="rounded-[12px] bg-brand-soft p-3 text-sm text-brand-strong" role="status">{msg}</p>}
      {canReserve && <section className="card space-y-3 p-5">
        <h2 className="font-semibold">เครื่องทั้งชิ้นที่ส่งต่อมา</h2>
        {devices.length === 0 && <p className="text-sm text-muted">ยังไม่มีเครื่องที่ส่งต่อมา</p>}
        <ul className="space-y-2">
          {devices.map((d) => <li key={d.code} className="rounded-xl bg-surface-2 p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
            <div><p className="font-semibold">{d.description} · <span className="mono-code">{formatItemCode(d.code)}</span></p><p className="text-xs text-muted">ส่งมอบ {formatDate(d.handed_over_at)} · {d.received_at ? `รับแล้ว ${formatDate(d.received_at)}` : "รอยืนยันรับ"}</p></div>
            {!d.received_at && <button type="button" className="btn-primary" onClick={() => receiveDevice(d.code)}>ยืนยันรับเครื่อง</button>}
            </div>
            {d.received_at && !d.outcome && <OutcomeForm code={d.code} onDone={reload} />}
            {d.outcome && <p className="mt-2 text-xs text-muted">ส่งผลแล้ว · {d.review_status === "verified" ? "ยืนยันแล้ว" : d.review_status === "rejected" ? "ไม่ผ่านการตรวจ" : "รอแอดมินตรวจ"}</p>}
          </li>)}
        </ul>
      </section>}
      <section className="card overflow-hidden">
        <Tabs label="คลังอะไหล่" tabs={[
          { id: "shelf", label: "คลังอะไหล่", content: (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <select className="input w-auto" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="ประเภท">
                  <option value="">ทุกประเภท</option>
                  {cats.map((c) => <option key={c.slug} value={c.slug}>{c.name_th}</option>)}
                </select>
                <button type="button" className="btn-ghost" onClick={async () => setNear(await getPosition())}>
                  <LocateFixed size={16} aria-hidden /> {near ? "เรียงตามระยะแล้ว" : "ใกล้ฉัน"}
                </button>
              </div>
              {available === null && <div className="h-32 animate-pulse rounded-[12px] bg-surface-2" />}
              {available?.length === 0 && <p className="text-sm text-muted">ยังไม่มีชิ้นส่วนในคลังตอนนี้</p>}
              <ul className="grid gap-3 md:grid-cols-2">
                {available?.map((p) => card(p, canReserve && (
                  <button type="button" className="btn-primary w-full" onClick={() => act(p.code, "reserve")}><Wrench size={16} aria-hidden /> จองชิ้นนี้</button>
                )))}
              </ul>
            </div>
          ) },
          ...(canReserve ? [{ id: "mine", label: "ของฉัน", content: (
            <ul className="grid gap-3 md:grid-cols-2">
              {mine.length === 0 && <li className="text-sm text-muted">ยังไม่ได้จองชิ้นส่วน</li>}
              {mine.map((p) => card(p,
                p.status === "reserved" ? <button type="button" className="btn-ghost w-full" onClick={() => act(p.code, "release")}>ยกเลิกการจอง</button>
                  : p.status === "handed_over" ? <UsedForm code={p.code} onDone={() => { setMsg(`ขอบคุณ! ผู้ส่งได้รับ +${p.bonus_points} แต้ม`); reload(); }} />
                  : p.used_note ? <p className="text-xs text-muted">ใช้ซ่อม: {p.used_note}</p> : null,
              ))}
            </ul>
          ) }] : []),
        ]} />
      </section>
    </div>
  );
}
