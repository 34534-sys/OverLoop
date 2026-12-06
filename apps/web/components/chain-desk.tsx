"use client";

import { CircleCheck, Factory, LocateFixed, Recycle, ScanLine, TriangleAlert, Truck, X } from "lucide-react";
import { StatusBadge } from "./lot-ui";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client-api";
import { formatDate, formatKg, nf } from "@/lib/format";
import { getPosition, parseAnyCode, parseLotCode, STATUS, withinTolerance } from "@/lib/lots";
import type { ItemView, Lot, LotSummary, Organization, User } from "@/lib/types";
import { LotFacts } from "./lot-facts";
import { QrScanButton } from "./qr-scan";
import { RequireRole } from "./require-role";

export function ChainDesk() {
  return <RequireRole roles={["transporter", "recycler", "admin"]}>{(u) => <Desk user={u} />}</RequireRole>;
}

function Desk({ user }: { user: User }) {
  const [code, setCode] = useState("");
  const [lot, setLot] = useState<Lot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const open = useCallback(async (raw: string) => {
    if (!raw.trim()) return;
    setError(null);
    setDone(null);
    try {
      const parsed = parseAnyCode(raw);
      let lotCode = parsed?.code ?? parseLotCode(raw);
      if (parsed?.kind === "item") {
        // An item sticker was scanned: open the lot it belongs to.
        const item = await api<ItemView>(`/items/${encodeURIComponent(parsed.code)}`);
        if (!item.lot) throw new ApiError(404, "no_lot", "ชิ้นนี้ยังไม่อยู่ในล็อต");
        lotCode = item.lot.code;
        setCode(lotCode);
      }
      setLot(await api<Lot>(`/chain/lots/${encodeURIComponent(lotCode)}`));
    } catch (e) {
      setLot(null);
      setError(e instanceof ApiError ? e.message : "เปิดล็อตไม่สำเร็จ");
    }
  }, []);

  const onDone = (l: Lot, msg: string) => {
    setLot(l);
    setDone(msg);
    setReload((n) => n + 1);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="space-y-4">
        <section className="card space-y-4 p-5">
          <div className="flex flex-col items-center gap-3 rounded-2xl bg-brand-soft/60 p-6 text-center">
            <QrScanButton
              onCode={(c) => { setCode(c); open(c); }}
              className="btn-primary btn-lg"
              ariaLabel="สแกน Waste Tag"
              label={<><ScanLine size={20} aria-hidden /> สแกน Waste Tag หรือป้ายสินค้า</>}
            />
            <p className="text-sm text-muted">สแกน QR บนป้ายล็อตหรือสติกเกอร์สินค้า หรือพิมพ์รหัสด้านล่าง</p>
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); open(code); }}>
            <input className="input font-mono uppercase" placeholder="WT-XXXXXX หรือ IT-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} aria-label="รหัส Waste Tag" />
            <button className="btn-primary">เปิด</button>
          </form>
          {error && <p className="text-sm text-danger" role="alert">{error}</p>}
        </section>

        {done && <p className="flex items-center gap-2 rounded-[20px] bg-brand-soft p-4 font-semibold text-brand-strong" role="status"><CircleCheck size={20} aria-hidden /> {done}</p>}

        {lot && (
          <section className="card space-y-5 p-5">
            <LotFacts lot={lot} />
            <ActionForm key={`${lot.code}-${lot.status}`} lot={lot} user={user} onDone={onDone} />
            <Link href={`/t/${lot.code}`} className="block text-center text-sm underline">ดูหน้าติดตามสาธารณะ</Link>
          </section>
        )}
      </div>

      <WorkLists user={user} reload={reload} onPick={(c) => { setCode(c); open(c); }} />
    </div>
  );
}

function ActionForm({ lot, user, onDone }: { lot: Lot; user: User; onDone: (l: Lot, msg: string) => void }) {
  switch (lot.next_action) {
    case "pickup":
      return <PickupForm lot={lot} onDone={onDone} />;
    case "receive":
      return <WeighForm lot={lot} expected={lot.pickup_kg ?? 0} expectedLabel="น้ำหนักตอนรถรับ" action="receive" cta="ยืนยันรับเข้าโรงงาน" msg="บันทึกรับเข้าแล้ว" onDone={onDone} />;
    case "complete":
      return <CompleteForm lot={lot} onDone={onDone} />;
  }
  let why = `ล็อตนี้อยู่ในสถานะ “${STATUS[lot.status].label}”`;
  if (user.role === "recycler" && (lot.status === "in_transit" || lot.status === "received")) why = "ล็อตนี้ไม่ได้ส่งมาที่โรงงานของคุณ";
  if (user.role === "transporter" && lot.status === "open") why = "ล็อตนี้ยังไม่ได้ปิดที่จุดรับ";
  return <p className="rounded-xl bg-surface-2 p-4 text-sm">ไม่มีขั้นตอนให้คุณทำ — {why}</p>;
}

function useSubmit(onDone: (l: Lot, msg: string) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(path: string, body: object, msg: string, withGps = true) {
    setBusy(true);
    setError(null);
    try {
      const pos = withGps ? await getPosition() : null;
      const l = await api<Lot>(path, { method: "POST", body: JSON.stringify({ ...body, ...(pos ?? {}) }) });
      onDone(l, msg);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "บันทึกไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function DiffNote({ expected, actual, label }: { expected: number; actual: number; label: string }) {
  if (!(actual > 0)) return null;
  const c = withinTolerance(expected, actual);
  return (
    <p className={`text-sm font-semibold ${c.ok ? "text-brand-strong" : "text-danger"}`}>
      เทียบ{label} {formatKg(expected)}: {c.diff >= 0 ? "+" : ""}{nf(c.diff, 2)} kg ({c.pct >= 0 ? "+" : ""}{nf(c.pct, 1)}%) —{" "}
      {c.ok ? "อยู่ในเกณฑ์" : "เกินเกณฑ์ ระบบจะแจ้งผู้ดูแล"}
    </p>
  );
}

export function PickupForm({ lot, onDone }: { lot: Lot; onDone: (l: Lot, msg: string) => void }) {
  const [orgs, setOrgs] = useState<Organization[]>([]);
  const [weight, setWeight] = useState(""); // weigh on the truck scale; never pre-filled
  const [plate, setPlate] = useState("");
  const [dest, setDest] = useState("");
  const { busy, error, run } = useSubmit(onDone);
  useEffect(() => {
    api<{ organizations: Organization[] }>("/organizations?kind=recycler").then((r) => setOrgs(r.organizations)).catch(() => {});
  }, []);
  const w = parseFloat(weight);
  return (
    <form
      className="space-y-3 border-t border-line pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(`/chain/lots/${lot.code}/pickup`, { weight_kg: w, vehicle_plate: plate, recycler_org_id: dest }, "บันทึกรับของขึ้นรถแล้ว");
      }}
    >
      <h3 className="flex items-center gap-2 font-semibold"><Truck size={18} className="text-brand" aria-hidden /> รับของขึ้นรถ</h3>
      <label className="block text-sm font-medium">น้ำหนักที่ชั่งได้ (kg)
        <input className="input mt-1 text-xl font-bold" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} required />
      </label>
      {lot.sealed_kg != null && <p className="text-xs text-muted">อ้างอิง: น้ำหนักตอนปิดล็อต {formatKg(lot.sealed_kg)}</p>}
      <DiffNote expected={lot.sealed_kg ?? 0} actual={w} label="น้ำหนักปิดล็อต" />
      <label className="block text-sm font-medium">ทะเบียนรถ
        <input className="input mt-1" value={plate} onChange={(e) => setPlate(e.target.value)} placeholder="เช่น 1กข 1234 กทม" required />
      </label>
      <label className="block text-sm font-medium">โรงงานปลายทาง
        <select className="input mt-1" value={dest} onChange={(e) => setDest(e.target.value)} required>
          <option value="">เลือกโรงงาน…</option>
          {orgs.map((o) => <option key={o.id} value={o.id}>{o.name} · {o.province}</option>)}
        </select>
      </label>
      {lot.stream === "hazardous" && <p className="flex items-start gap-2 rounded-2xl bg-danger-soft p-3 text-sm text-danger"><TriangleAlert size={16} className="mt-0.5 shrink-0" aria-hidden /> ล็อตของเสียอันตราย เลือกโรงงานที่มีใบอนุญาตกำจัดของเสียอันตราย</p>}
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <button className="btn-primary btn-lg w-full" disabled={busy || !(w > 0) || !dest || plate.trim().length < 2}>{busy ? "กำลังบันทึก…" : "ยืนยันรับของ"}</button>
    </form>
  );
}

function WeighForm({ lot, expected, expectedLabel, action, cta, msg, onDone }: {
  lot: Lot; expected: number; expectedLabel: string; action: "receive"; cta: string; msg: string; onDone: (l: Lot, msg: string) => void;
}) {
  const [weight, setWeight] = useState("");
  const { busy, error, run } = useSubmit(onDone);
  const w = parseFloat(weight);
  return (
    <form className="space-y-3 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); run(`/chain/lots/${lot.code}/${action}`, { weight_kg: w }, msg); }}>
      <h3 className="flex items-center gap-2 font-semibold"><Factory size={18} className="text-brand" aria-hidden /> รับเข้าโรงงาน</h3>
      <label className="block text-sm font-medium">น้ำหนักที่ชั่งเข้าโรงงาน (kg)
        <input className="input mt-1 text-xl font-bold" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} autoFocus required />
      </label>
      <DiffNote expected={expected} actual={w} label={expectedLabel} />
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <button className="btn-primary btn-lg w-full" disabled={busy || !(w > 0)}>{busy ? "กำลังบันทึก…" : cta}</button>
    </form>
  );
}

const MATERIALS = ["เหล็ก", "ทองแดง", "อะลูมิเนียม", "พลาสติก", "แผงวงจร (PCB)", "แก้ว", "แบตเตอรี่ส่งสกัดโลหะ", "ของเสียอันตรายส่งกำจัด", "เศษที่ใช้ไม่ได้"];

function CompleteForm({ lot, onDone }: { lot: Lot; onDone: (l: Lot, msg: string) => void }) {
  const [rows, setRows] = useState([{ k: 1, name: "", kg: "" }]);
  const [cert, setCert] = useState("");
  const { busy, error, run } = useSubmit(onDone);
  const total = rows.reduce((s, r) => s + (parseFloat(r.kg) || 0), 0);
  const valid = rows.every((r) => r.name.trim() && parseFloat(r.kg) > 0) && cert.trim();
  const received = lot.received_kg ?? 0;
  return (
    <form
      className="space-y-3 border-t border-line pt-4"
      onSubmit={(e) => {
        e.preventDefault();
        const materials: Record<string, number> = {};
        for (const r of rows) materials[r.name.trim()] = (materials[r.name.trim()] ?? 0) + parseFloat(r.kg);
        run(`/chain/lots/${lot.code}/complete`, { materials, certificate_no: cert }, "บันทึกผลการแปรรูปแล้ว", false);
      }}
    >
      <h3 className="flex items-center gap-2 font-semibold"><Recycle size={18} className="text-brand" aria-hidden /> บันทึกผลการแปรรูป</h3>
      <datalist id="materials">{MATERIALS.map((m) => <option key={m} value={m} />)}</datalist>
      {rows.map((r, i) => (
        <div key={r.k} className="grid grid-cols-[1fr_110px_auto] items-end gap-2">
          <label className="text-xs font-medium">วัสดุ
            <input className="input mt-1 py-2" list="materials" value={r.name} onChange={(e) => setRows((rs) => rs.map((x) => (x.k === r.k ? { ...x, name: e.target.value } : x)))} />
          </label>
          <label className="text-xs font-medium">kg
            <input className="input mt-1 py-2" inputMode="decimal" value={r.kg} onChange={(e) => setRows((rs) => rs.map((x) => (x.k === r.k ? { ...x, kg: e.target.value } : x)))} />
          </label>
          <button type="button" className="pb-2 text-muted hover:text-danger disabled:opacity-30" disabled={rows.length === 1} onClick={() => setRows((rs) => rs.filter((x) => x.k !== r.k))} aria-label={`ลบแถวที่ ${i + 1}`}><X size={18} aria-hidden /></button>
        </div>
      ))}
      <button type="button" className="btn-ghost w-full" onClick={() => setRows((rs) => [...rs, { k: Date.now(), name: "", kg: "" }])}>+ เพิ่มวัสดุ</button>
      <p className="text-sm">รวม <b>{formatKg(total)}</b>{received > 0 && <> · ได้คืน {nf((total / received) * 100, 1)}% ของที่รับเข้า ({formatKg(received)})</>}</p>
      <label className="block text-sm font-medium">เลขใบรับรองการกำจัด/รีไซเคิล
        <input className="input mt-1" value={cert} onChange={(e) => setCert(e.target.value)} placeholder="เช่น CERT-2026-0001" />
      </label>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
      <button className="btn-primary btn-lg w-full" disabled={busy || !valid}>{busy ? "กำลังบันทึก…" : "ยืนยันแปรรูปเสร็จ"}</button>
    </form>
  );
}

function WorkLists({ user, reload, onPick }: { user: User; reload: number; onPick: (code: string) => void }) {
  const isTransporter = user.role === "transporter" || user.role === "admin";
  const [view, setView] = useState<"available" | "mine">(isTransporter ? "available" : "mine");
  const [lots, setLots] = useState<LotSummary[] | null>(null);
  const [near, setNear] = useState<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const q = new URLSearchParams({ view });
    if (view === "available" && near) {
      q.set("lat", String(near.lat));
      q.set("lng", String(near.lng));
    }
    api<{ lots: LotSummary[] }>(`/chain/lots?${q}`)
      .then((r) => { if (!cancelled) setLots(r.lots); })
      .catch(() => { if (!cancelled) setLots([]); });
    return () => { cancelled = true; };
  }, [view, near, reload]);

  const tab = (id: typeof view, label: string) => (
    <button role="tab" aria-selected={view === id} onClick={() => { setLots(null); setView(id); }}
      className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-semibold ${view === id ? "bg-surface text-brand-strong shadow-sm" : "text-muted"}`}>
      {label}
    </button>
  );

  return (
    <aside className="space-y-3">
      {isTransporter ? (
        <div role="tablist" className="flex gap-1 rounded-xl bg-surface-2 p-1">
          {tab("available", "รอรับ")}
          {tab("mine", "งานของฉัน")}
        </div>
      ) : (
        <h2 className="font-bold">งานของโรงงาน</h2>
      )}
      {view === "available" && (
        <button className="btn-ghost w-full text-sm" onClick={async () => setNear(await getPosition())}>
          <LocateFixed size={16} aria-hidden /> {near ? "เรียงตามระยะจากตำแหน่งของคุณแล้ว" : "เรียงตามระยะทางจากฉัน"}
        </button>
      )}
      {lots === null && <div className="h-32 animate-pulse rounded-2xl bg-surface-2" />}
      {lots?.length === 0 && <p className="card p-4 text-center text-sm text-muted">ยังไม่มีงานในรายการนี้</p>}
      {lots?.map((l) => (
        <button key={l.code} onClick={() => onPick(l.code)} className="card card-hover block w-full space-y-1.5 p-4 text-left text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="mono-code font-semibold">{l.code}</span>
            <StatusBadge status={l.status} />
          </div>
          <p className="text-xs text-muted">
            {l.stream === "hazardous" && "อันตราย · "}{l.drop_point_name} · {l.province}
            {l.distance_km != null && ` · ${nf(l.distance_km, 1)} km`}
          </p>
          <p className="text-xs">
            {formatKg(l.received_kg ?? l.pickup_kg ?? l.sealed_kg ?? l.items_kg)} · {l.items_count} ชิ้น
            {l.recycler_name && ` → ${l.recycler_name}`}
            {l.updated_at && <span className="text-muted"> · {formatDate(l.updated_at)}</span>}
          </p>
          {l.flagged && <p className="flex items-center gap-1 text-xs font-semibold text-danger"><TriangleAlert size={13} aria-hidden /> รอตรวจสอบน้ำหนัก</p>}
        </button>
      ))}
    </aside>
  );
}
