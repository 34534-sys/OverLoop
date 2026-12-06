"use client";

import { MapPin } from "lucide-react";
import { CategoryIcon, StatusIcon } from "./icons";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { api, ApiError } from "@/lib/client-api";
import { formatDate, formatKg, nf } from "@/lib/format";
import type { Intake, User } from "@/lib/types";
import { formatItemCode, ROLE_LABEL, STATUS } from "@/lib/lots";
import { AppointmentsList } from "./appointments-list";

export function MemberDashboard() {
  const { user, loading, logout, refresh } = useAuth();
  const router = useRouter();
  const [history, setHistory] = useState<Intake[] | null>(null);

  useEffect(() => {
    if (!loading && !user) router.replace("/login?next=/me");
  }, [loading, user, router]);

  useEffect(() => {
    if (!user) return;
    api<{ intakes: Intake[] }>("/me/history").then((r) => setHistory(r.intakes)).catch(() => setHistory([]));
  }, [user]);

  if (loading || !user) return <div className="h-72 animate-pulse rounded-2xl bg-surface-2" />;

  // ~0.06 kg CO2e absorbed per tree per day → show as "tree-days" for a relatable number.
  const treeDays = Math.round(user.total_co2_kg / 0.06);

  return (
    <div className="space-y-8">
      <div className="grid gap-4 md:grid-cols-[380px_1fr] md:items-start">
        <MemberCard user={user} />
        <dl className="grid grid-cols-2 gap-3">
          <Stat label="ส่งแล้ว" value={`${nf(user.items_count)} ชิ้น`} />
          <Stat label="น้ำหนักรวม" value={formatKg(user.total_kg)} />
          <Stat label="ช่วยลดก๊าซเรือนกระจก (ประมาณ)" value={formatKg(user.total_co2_kg)} hint={treeDays > 0 ? `เท่ากับต้นไม้ 1 ต้นดูดซับ ${nf(treeDays)} วัน` : undefined} wide />
        </dl>
      </div>

      <NameEditor user={user} onSaved={refresh} />
      <AppointmentsList />

      <section className="space-y-3" aria-labelledby="history-title">
        <h2 id="history-title" className="text-xl font-bold">ของที่ฉันส่ง</h2>
        {history === null && <div className="h-24 animate-pulse rounded-2xl bg-surface-2" />}
        {history?.length === 0 && (
          <div className="card space-y-3 p-6 text-center">
            <p className="text-base text-muted">ยังไม่เคยส่งของ</p>
            <Link href="/drop-points" className="btn-primary"><MapPin size={20} aria-hidden /> หาจุดรับใกล้ฉัน</Link>
          </div>
        )}
        <ul className="space-y-3">
          {history?.map((h) => <HistoryEntry key={h.id} h={h} />)}
        </ul>
      </section>

      <button onClick={async () => { await logout(); router.push("/"); }} className="min-h-12 text-base text-muted underline">ออกจากระบบ</button>
    </div>
  );
}

/** One drop-off as a sentence ("ส่งมือถือ 2 ชิ้น"), its status in words; codes folded away. */
function HistoryEntry({ h }: { h: Intake }) {
  const what = h.items.map((it) => `${it.category_name} ${nf(it.qty)} ชิ้น`).join(", ");
  const tags = h.items.flatMap((it) => it.tags ?? []);
  return (
    <li className="card space-y-3 p-5">
      <div className="flex items-start gap-3">
        <span className="icon-tile h-12 w-12"><CategoryIcon slug={h.items[0]?.category_slug ?? ""} size={24} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-semibold">ส่ง{what}</p>
          <p className="text-base text-muted">ที่ <Link href={`/drop-points/${h.drop_point_slug}`} className="underline underline-offset-2 hover:text-brand">{h.drop_point_name}</Link> · {formatDate(h.created_at)}</p>
        </div>
        <span className="badge-good shrink-0 text-base">+{nf(h.total_points)} แต้ม</span>
      </div>
      {h.lots && h.lots.length > 0 && (
        <p className="flex flex-wrap items-center gap-2 text-base">
          ตอนนี้: {[...new Set(h.lots.map((l) => l.status))].map((st) => (
            <span key={st} className={STATUS[st].tone}><StatusIcon status={st} size={14} />{STATUS[st].label}</span>
          ))}
        </p>
      )}
      {h.items.flatMap((it) => it.reused ?? []).map((r, k) => (
        <p key={k} className="rounded-[12px] bg-brand-soft p-3 text-base text-brand-strong">ร้านซ่อมนำ{r.label}จากของที่คุณส่งไปใช้ซ่อมแล้ว ได้เพิ่ม +{nf(r.points)} แต้ม</p>
      ))}
      {(tags.length > 0 || (h.lots?.length ?? 0) > 0) && (
        <details className="rounded-[12px] border border-line">
          <summary className="flex min-h-12 cursor-pointer items-center px-4 text-base font-medium">ดูรหัสป้ายและติดตามละเอียด</summary>
          <ul className="flex flex-wrap gap-2 border-t border-line p-4">
            {tags.map((t) => (
              <li key={t}><Link href={`/i/${t}`} className="mono-code inline-flex min-h-12 items-center rounded-lg border border-line px-3 text-base hover:border-brand hover:text-brand">{formatItemCode(t)}</Link></li>
            ))}
            {h.lots?.map((l) => (
              <li key={l.code}><Link href={`/t/${l.code}`} className="inline-flex min-h-12 items-center rounded-lg border border-line px-3 text-base hover:border-brand hover:text-brand">ล็อต <span className="mono-code ml-1">{l.code}</span></Link></li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function MemberCard({ user }: { user: User }) {
  return (
    <section aria-labelledby="member-card-title" className="relative overflow-hidden rounded-[20px] bg-sidebar p-5 text-sidebar-ink sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="member-card-title" className="text-base text-sidebar-muted">บัตรสมาชิก</h2>
          <p className="text-2xl font-bold">{user.display_name || "สมาชิก"}</p>
        </div>
        {user.role !== "citizen" && <span className="shrink-0 whitespace-nowrap rounded-full bg-white/20 px-3 py-1 text-sm">{ROLE_LABEL[user.role]}</span>}
      </div>
      <div className="mt-4 flex flex-col items-center gap-3 rounded-[16px] bg-white p-4 text-[#042c53]">
        <QRCodeSVG value={user.member_code} size={220} level="M" title={`QR รหัสสมาชิก ${user.member_code}`} />
        <p className="text-center text-lg font-bold">ยื่นให้เจ้าหน้าที่สแกน</p>
        <p className="mono-code text-xl tracking-widest">{user.member_code}</p>
      </div>
      <p className="mt-4 flex items-baseline justify-between gap-2">
        <span className="text-lg text-sidebar-muted">แต้มของฉัน</span>
        <span><span className="text-4xl font-bold tabular-nums">{nf(user.points_balance)}</span> <span className="text-lg">แต้ม</span></span>
      </p>
    </section>
  );
}

function Stat({ label, value, hint, wide }: { label: string; value: string; hint?: string; wide?: boolean }) {
  return (
    <div className={`card p-5 ${wide ? "col-span-2" : ""}`}>
      <dt className="text-base text-muted">{label}</dt>
      <dd className="mt-1 text-2xl font-bold tracking-tight tabular-nums">{value}</dd>
      {hint && <dd className="mt-1 text-sm text-muted">{hint}</dd>}
    </div>
  );
}

function NameEditor({ user, onSaved }: { user: User; onSaved: () => Promise<void> }) {
  const [name, setName] = useState(user.display_name);
  const [msg, setMsg] = useState<string | null>(null);
  if (user.display_name && name === user.display_name && !msg) {
    return null; // only nag when the name is missing; editing lives behind the empty state
  }
  return (
    <form
      className="card flex flex-wrap items-end gap-3 p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await api("/me", { method: "PATCH", body: JSON.stringify({ display_name: name }) });
          setMsg("บันทึกแล้ว");
          await onSaved();
        } catch (err) {
          setMsg(err instanceof ApiError ? err.message : "บันทึกไม่สำเร็จ");
        }
      }}
    >
      <label className="min-w-48 flex-1 text-base font-semibold">
        ชื่อที่แสดงบนบัตร
        <input className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="เช่น สมชาย" maxLength={60} />
      </label>
      <button className="btn-primary">บันทึก</button>
      {msg && <p className="w-full text-base text-muted">{msg}</p>}
    </form>
  );
}
