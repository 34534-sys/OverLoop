"use client";

import { useCallback, useEffect, useState } from "react";
import { PackageCheck, Printer, Recycle } from "lucide-react";
import { api, ApiError } from "@/lib/client-api";
import { formatDate } from "@/lib/format";
import type { CaptureGuides, Observation } from "@/lib/integrity";
import { formatItemCode, parseAnyCode } from "@/lib/lots";
import { harvestDefaults, PART_STATUS, partLabel, WIPE_METHODS, type PartView } from "@/lib/parts";
import { HarvestPanel } from "./harvest-panel";
import { ItemLabelSheet } from "./item-labels";
import { QrScanButton } from "./qr-scan";

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

/** Record how a data-bearing part was wiped; "destroyed" takes it out of circulation for good. */
export function WipeForm({ code, onDone }: { code: string; onDone: () => void }) {
  const [method, setMethod] = useState("factory_reset");
  const [error, setError] = useState<string | null>(null);
  async function submit() {
    setError(null);
    try {
      await api(`/staff/parts/${code}/wipe`, { method: "POST", body: JSON.stringify({ method }) });
      onDone();
    } catch (e) {
      setError(errText(e, "บันทึกไม่สำเร็จ"));
    }
  }
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs font-medium">วิธีล้างข้อมูล
        <select className="input mt-1 w-auto py-2" value={method} onChange={(e) => setMethod(e.target.value)}>
          {WIPE_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
      </label>
      <button type="button" className="btn-primary" onClick={submit}>บันทึกการล้างข้อมูล</button>
      {error && <p className="w-full text-sm text-danger" role="alert">{error}</p>}
    </div>
  );
}

type Device = { code: string; category_slug: string; description: string; condition: string; quantity: number; lot_status: string | null; transferred: boolean; is_part: boolean; observations: Observation[]; harvested: string[] };
type ReusePartner = { id: string; name: string };

/** Counter tab: harvest parts from a device, wipe data-bearing parts, hand reserved parts to shops. */
export function StaffParts() {
  const [guides, setGuides] = useState<CaptureGuides | null>(null);
  const [code, setCode] = useState("");
  const [device, setDevice] = useState<Device | null>(null);
  const [printed, setPrinted] = useState<PartView[]>([]);
  const [parts, setParts] = useState<PartView[]>([]);
  const [partners, setPartners] = useState<ReusePartner[]>([]);
  const [partnerID, setPartnerID] = useState("");
  const [wipeMethod, setWipeMethod] = useState("factory_reset");
  const [wipeNote, setWipeNote] = useState("");
  const [sending, setSending] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [n, setN] = useState(0);
  const reload = useCallback(() => setN((x) => x + 1), []);

  useEffect(() => { api<CaptureGuides>("/capture-guides").then(setGuides).catch(() => {}); }, []);
  useEffect(() => { api<{ partners: ReusePartner[] }>("/staff/reuse-partners").then((r) => setPartners(r.partners)).catch(() => {}); }, []);
  useEffect(() => {
    let off = false;
    api<{ parts: PartView[] }>("/staff/parts").then((r) => { if (!off) setParts(r.parts); }).catch(() => {});
    return () => { off = true; };
  }, [n]);

  async function open(raw: string) {
    const p = parseAnyCode(raw);
    setMsg(null);
    setDevice(null);
    setPartnerID(""); setWipeMethod("factory_reset"); setWipeNote("");
    if (!p || p.kind !== "item") return setMsg({ ok: false, text: "สแกนป้ายสินค้า (IT-…) ของเครื่อง" });
    try {
      const d = await api<Device>(`/staff/items/${p.code}`);
      if (d.is_part) return setMsg({ ok: false, text: "ป้ายนี้เป็นชิ้นส่วนอยู่แล้ว" });
      setDevice(d);
    } catch (e) {
      setMsg({ ok: false, text: errText(e, "ไม่พบป้ายนี้") });
    }
  }

  async function handover(raw: string) {
    const p = parseAnyCode(raw);
    if (!p || p.kind !== "item") return setMsg({ ok: false, text: "สแกนป้ายชิ้นส่วน (IT-…)" });
    try {
      await api(`/staff/parts/${p.code}/handover`, { method: "POST" });
      setMsg({ ok: true, text: `ส่งมอบ ${formatItemCode(p.code)} ให้ร้านซ่อมแล้ว` });
      reload();
    } catch (e) {
      setMsg({ ok: false, text: errText(e, "ส่งมอบไม่สำเร็จ") });
    }
  }

  async function recycle(code: string) {
    try {
      await api(`/staff/parts/${code}/recycle`, { method: "POST", body: JSON.stringify({ note: "ใช้งานไม่ได้" }) });
      reload();
    } catch (e) {
      setMsg({ ok: false, text: errText(e, "บันทึกไม่สำเร็จ") });
    }
  }

  async function handoverDevice() {
    if (!device || !partnerID) return;
    setSending(true);
    setMsg(null);
    try {
      await api(`/staff/items/${device.code}/reuse`, { method: "POST", body: JSON.stringify({ partner_id: partnerID, wipe_method: wipeMethod, wipe_note: wipeNote }) });
      setMsg({ ok: true, text: `ส่งมอบ ${formatItemCode(device.code)} แล้ว รอพาร์ทเนอร์ยืนยันรับก่อนนับผล` });
      setDevice(null); setCode(""); setWipeNote(""); reload();
    } catch (e) {
      setMsg({ ok: false, text: errText(e, "ส่งต่อไม่สำเร็จ") });
    } finally { setSending(false); }
  }

  const rubric = device && guides?.categories[device.category_slug]?.parts.filter((p) => !device.harvested.includes(p.id));
  const needsWipe = parts.filter((p) => p.status === "needs_wipe");
  const reserved = parts.filter((p) => p.status === "reserved");
  const shelf = parts.filter((p) => p.status === "available");

  return (
    <div className="space-y-5">
      {msg && <p className={`rounded-[12px] p-3 text-sm ${msg.ok ? "bg-brand-soft text-brand-strong" : "bg-danger/10 text-danger"}`} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}

      <section className="card space-y-4 p-5 print:hidden">
        <h2 className="font-bold">ถอดชิ้นส่วนจากเครื่อง</h2>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); open(code); }}>
          <input className="input" placeholder="รหัสป้ายเครื่อง IT-…" value={code} onChange={(e) => setCode(e.target.value)} aria-label="รหัสป้ายเครื่อง" />
          <QrScanButton onCode={(c) => { setCode(c); open(c); }} />
          <button className="btn-primary">เปิด</button>
        </form>
        {device && (
          <div className="space-y-2">
            <p className="text-sm"><span className="mono-code">{formatItemCode(device.code)}</span> · {device.description}</p>
            {device.transferred && <p className="text-sm text-brand-strong">เครื่องนี้ส่งต่อเพื่อใช้แล้ว</p>}
            {device.condition === "reusable" && device.quantity === 1 && device.lot_status === "open" && device.harvested.length === 0 && !device.transferred && (
              <div className="space-y-3 rounded-xl border border-line p-4">
                <h3 className="font-semibold">ส่งต่อทั้งเครื่องเพื่อใช้ต่อ</h3>
                <p className="text-xs text-muted">ตรวจสภาพและล้างข้อมูลก่อนส่งมอบ เครื่องจะออกจากล็อตรีไซเคิลเมื่อบันทึกสำเร็จ</p>
                {partners.length === 0 ? <p className="text-sm text-muted">ยังไม่มีพาร์ทเนอร์ร้านซ่อมที่เปิดรับ ให้ผู้ดูแลเพิ่มพาร์ทเนอร์จริงก่อน</p> : <>
                  <label className="block text-sm">พาร์ทเนอร์ผู้รับ
                    <select className="input mt-1" value={partnerID} onChange={(e) => setPartnerID(e.target.value)}><option value="">เลือกพาร์ทเนอร์</option>{partners.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
                  </label>
                  <label className="block text-sm">การล้างข้อมูล
                    <select className="input mt-1" value={wipeMethod} onChange={(e) => setWipeMethod(e.target.value)}>
                      <option value="factory_reset">รีเซ็ตโรงงานแล้ว</option><option value="secure_erase">ลบข้อมูลอย่างปลอดภัยแล้ว</option>
                      {device.category_slug !== "phone-tablet" && device.category_slug !== "computer" && <option value="not_applicable">เครื่องไม่เก็บข้อมูล (ต้องระบุเหตุผล)</option>}
                    </select>
                  </label>
                  <label className="block text-sm">หมายเหตุการตรวจเครื่องและล้างข้อมูล
                    <input className="input mt-1" value={wipeNote} onChange={(e) => setWipeNote(e.target.value)} maxLength={300} placeholder="เช่น เปิดใช้งานได้ ลบข้อมูลและถอดบัญชีแล้ว" />
                  </label>
                  <button type="button" className="btn-primary" disabled={sending || !partnerID || (wipeMethod === "not_applicable" && wipeNote.trim().length < 10)} onClick={handoverDevice}>{sending ? "กำลังบันทึก…" : "ยืนยันส่งมอบทั้งเครื่อง"}</button>
                </>}
              </div>
            )}
            {device.harvested.length > 0 && <p className="text-xs text-muted">ถอดไปแล้ว {device.harvested.length} ชิ้น</p>}
            {rubric?.some((p) => p.salvageable) ? (
              <HarvestPanel key={device.code} deviceCode={device.code} parts={rubric} defaults={harvestDefaults(device.observations, rubric)}
                onDone={(created) => { setPrinted(created); setDevice(null); setCode(""); reload(); }} />
            ) : rubric && <p className="text-sm text-muted">ไม่มีชิ้นส่วนที่ถอดส่งต่อได้แล้วสำหรับเครื่องนี้</p>}
          </div>
        )}
      </section>

      {printed.length > 0 && (
        <section className="card space-y-3 p-5">
          <div className="flex flex-wrap items-center gap-3 print:hidden">
            <h2 className="font-bold">ป้ายชิ้นส่วนใหม่ {printed.length} ใบ</h2>
            <button type="button" className="btn-primary" onClick={() => window.print()}><Printer size={16} aria-hidden /> พิมพ์ป้าย</button>
            <button type="button" className="btn-ghost" onClick={() => setPrinted([])}>ปิด</button>
          </div>
          <ItemLabelSheet tags={printed.map((p) => partLabel(p))} origin={window.location.origin} />
        </section>
      )}

      <section className="card space-y-3 p-5 print:hidden">
        <h2 className="font-bold">รอล้างข้อมูล <span className="text-sm font-normal text-muted">({needsWipe.length})</span></h2>
        <p className="text-xs text-muted">ชิ้นส่วนที่เก็บข้อมูลได้ต้องล้างก่อนขึ้นคลัง ถ้าล้างไม่ได้ให้ทำลายและเลือก “ล้างไม่ได้ — ทำลายแล้ว”</p>
        {needsWipe.length === 0 && <p className="text-sm text-muted">ไม่มีรายการ</p>}
        <ul className="divide-y divide-line">
          {needsWipe.map((p) => (
            <li key={p.code} className="space-y-2 py-3">
              <p className="text-sm font-semibold">{p.label} <span className="mono-code text-xs text-muted">{formatItemCode(p.code)}</span></p>
              <p className="text-xs text-muted">จาก {p.source_description}</p>
              <WipeForm code={p.code} onDone={() => { setMsg({ ok: true, text: `บันทึกการล้างข้อมูล ${formatItemCode(p.code)} แล้ว` }); reload(); }} />
            </li>
          ))}
        </ul>
      </section>

      <section className="card space-y-3 p-5 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">จองแล้ว รอส่งมอบ <span className="text-sm font-normal text-muted">({reserved.length})</span></h2>
          <QrScanButton onCode={handover} label={<><PackageCheck size={16} aria-hidden /> สแกนส่งมอบ</>} ariaLabel="สแกนป้ายชิ้นส่วนเพื่อส่งมอบ" className="btn-primary" />
        </div>
        {reserved.length === 0 && <p className="text-sm text-muted">ไม่มีรายการ</p>}
        <ul className="divide-y divide-line">
          {reserved.map((p) => (
            <li key={p.code} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div>
                <p className="text-sm font-semibold">{p.label} <span className="mono-code text-xs text-muted">{formatItemCode(p.code)}</span></p>
                <p className="text-xs text-muted">{p.reserved_by} · รับภายใน {p.reserve_expires_at && formatDate(p.reserve_expires_at)}</p>
              </div>
              <button type="button" className="btn-ghost" onClick={() => handover(p.code)}>ส่งมอบแล้ว</button>
            </li>
          ))}
        </ul>
      </section>

      <section className="card space-y-3 p-5 print:hidden">
        <h2 className="font-bold">อยู่ในคลัง <span className="text-sm font-normal text-muted">({shelf.length})</span></h2>
        <ul className="divide-y divide-line">
          {shelf.map((p) => (
            <li key={p.code} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <p className="text-sm">{p.label} <span className="mono-code text-xs text-muted">{formatItemCode(p.code)}</span> <span className={PART_STATUS[p.status].tone}>{PART_STATUS[p.status].label}</span></p>
              <button type="button" className="btn-ghost text-xs" onClick={() => recycle(p.code)}><Recycle size={14} aria-hidden /> ใช้ไม่ได้ ส่งรีไซเคิล</button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
