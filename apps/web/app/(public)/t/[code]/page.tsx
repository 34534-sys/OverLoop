import type { Metadata } from "next";
import { safeDecode } from "@/lib/lots";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { formatDate, formatKg, nf } from "@/lib/format";
import { EVENT_LABEL } from "@/lib/lots";
import { getLot, SITE_URL } from "@/lib/server-api";
import { PageHeader } from "@/components/page-header";
import { PassportCard } from "@/components/passport-card";
import { Tabs } from "@/components/tabs";
import type { Lot } from "@/lib/types";
import { LotRoute } from "@/components/lot-route";
import { CategoryTile } from "@/components/icons";
import { AuditorDetails, PlainTimeline, StatusBadge, StreamBadge } from "@/components/lot-ui";
import { ArrowRight, Circle, Recycle, ShieldAlert, ShieldCheck } from "lucide-react";

export async function generateMetadata({ params }: PageProps<"/t/[code]">): Promise<Metadata> {
  const { code } = await params;
  return {
    title: `ติดตามล็อต ${safeDecode(code).toUpperCase()}`,
    description: "เส้นทางขยะอิเล็กทรอนิกส์จากจุดรับคืนถึงโรงงานรีไซเคิล ตรวจสอบน้ำหนักทุกช่วง",
    robots: { index: false, follow: true },
  };
}

export default function TrackPage({ params }: PageProps<"/t/[code]">) {
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 pt-8">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-2xl bg-surface-2" />}>
        <Track params={params} />
      </Suspense>
    </div>
  );
}

async function Track({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const lot = await getLot(safeDecode(code));
  if (!lot) notFound();

  const at = (t: string) => lot.events.find((e) => e.type === t);
  const stops = [{ lat: lot.drop_point.lat, lng: lot.drop_point.lng, label: `1 · จุดรับ: ${lot.drop_point.name}`, mark: "1" }];
  const pu = at("picked_up");
  if (pu?.lat != null && pu.lng != null) stops.push({ lat: pu.lat, lng: pu.lng, label: `2 · รถรับของ: ${pu.org_name ?? ""}`, mark: "2" });
  const rc = at("received");
  if (rc?.lat != null && rc.lng != null) stops.push({ lat: rc.lat, lng: rc.lng, label: `3 · โรงงาน: ${rc.org_name ?? ""}`, mark: "3" });

  const history = (
    <ol className="relative ml-2 space-y-6 border-l-2 border-line pl-7">
      {lot.events.map((e) => (
        <li key={e.seq} className="relative">
          <span className="absolute top-0 -left-[43px] grid h-7 w-7 place-items-center rounded-full border-2 border-brand/30 bg-brand-soft text-brand" aria-hidden>
            <Circle size={8} fill="currentColor" />
          </span>
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <p className="font-semibold">{EVENT_LABEL[e.type]}</p>
            <p className="text-sm text-muted">{formatDate(e.created_at)}</p>
          </div>
          <p className="text-base text-muted">
            {[e.org_name, e.weight_kg != null ? `ชั่งน้ำหนัก ${formatKg(e.weight_kg)}` : null].filter(Boolean).join(" · ") || "บันทึกในระบบ"}
          </p>
          <p className="font-mono text-sm break-all text-muted">#{e.hash}</p>
        </li>
      ))}
    </ol>
  );
  const weights = (
    <div className="grid gap-6 md:grid-cols-2">
      <Weights lot={lot} />
      <div className="space-y-2">
        <LotRoute stops={stops} />
        <p className="text-sm text-muted">1 จุดรับ · 2 จุดที่รถรับของ · 3 โรงงาน — ตำแหน่งจากมือถือผู้รับ-ส่งตอนสแกน</p>
      </div>
    </div>
  );
  const facility = (
    <div className="space-y-5">
      {lot.materials ? <Materials lot={lot} /> : <p className="text-sm text-muted">ยังไม่มีผลการแปรรูป — โรงงานจะบันทึกวัสดุที่ได้คืนหลังแยกเสร็จ</p>}
      <div className="space-y-2">
        <h3 className="text-base font-semibold">ประเภทในล็อต</h3>
        <ul className="grid gap-2 sm:grid-cols-2">
          {lot.categories.map((c) => (
            <li key={c.slug} className="flex items-center gap-3 rounded-[10px] bg-surface-2 p-3 text-sm">
              <CategoryTile slug={c.slug} size={34} />
              <Link href={`/guide/${c.slug}`} className="flex-1 font-medium hover:text-brand">{c.name}</Link>
              <span className="text-muted tabular-nums">{nf(c.qty)} ชิ้น · {formatKg(c.weight_kg)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
  const summary = lot.categories.map((c) => c.name).slice(0, 2).join(", ") + (lot.categories.length > 2 ? " และอื่นๆ" : "");

  return (
    <>
      <PageHeader kicker="ติดตามของ" title="ของไปถึงไหนแล้ว" description={`${summary} · ${nf(lot.items_count)} ชิ้น จาก ${lot.drop_point.name}`} />

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <section aria-labelledby="where-now" className="card space-y-5 p-5 sm:p-6">
            <h2 id="where-now" className="text-xl font-bold">สถานะตอนนี้</h2>
            {lot.status === "cancelled" ? (
              <p className="rounded-[12px] bg-surface-2 p-4 text-base">ล็อตนี้ถูกยกเลิก ของในล็อตถูกย้ายไปล็อตใหม่ของจุดรับเดิม</p>
            ) : (
              <PlainTimeline status={lot.status} />
            )}
            <dl className="grid gap-3 border-t border-line pt-4 text-base sm:grid-cols-2">
              <div><dt className="text-sm text-muted">รับที่</dt><dd><Link href={`/drop-points/${lot.drop_point.slug}`} className="font-semibold underline underline-offset-2 hover:text-brand">{lot.drop_point.name}</Link></dd></div>
              <div><dt className="text-sm text-muted">ส่งต่อไปที่</dt><dd className="font-semibold">{lot.recycler?.name ?? "รอกำหนดโรงงาน"}</dd></div>
            </dl>
            {lot.stream === "hazardous" && <StreamBadge stream={lot.stream} />}
          </section>

          <AuditorDetails>
            <div className="space-y-3 border-b border-line bg-surface-2 px-5 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="mono-code text-xl font-bold">{lot.code}</span>
                <StreamBadge stream={lot.stream} />
                <StatusBadge status={lot.status} />
                {lot.flagged && <span className="badge-warn">ต้องตรวจสอบ</span>}
              </div>
              {lot.verified ? (
                <p className="flex items-start gap-3 text-base text-brand-strong">
                  <ShieldCheck size={20} className="shrink-0" aria-hidden />
                  <span><b>ลำดับข้อมูลครบถ้วน</b> — ทุกขั้นตอนเชื่อมกันด้วย hash (SHA-256) และตรวจซ้ำทุกครั้งที่เปิดหน้านี้</span>
                </p>
              ) : (
                <p className="flex items-start gap-3 text-base text-danger">
                  <ShieldAlert size={20} className="shrink-0" aria-hidden />
                  <span><b>ตรวจสอบความถูกต้องไม่ผ่าน</b> — ข้อมูลบางขั้นตอนอาจถูกแก้ไขภายหลัง</span>
                </p>
              )}
            </div>
            <Tabs label="ข้อมูลสำหรับผู้ตรวจสอบ" tabs={[
              { id: "history", label: "ประวัติการสแกน", content: history },
              { id: "weights", label: "น้ำหนักแต่ละช่วง", content: weights },
              { id: "facility", label: "โรงงาน", content: facility },
            ]} />
          </AuditorDetails>
        </div>

        <aside className="space-y-4 lg:sticky lg:top-24">
          <PassportCard kind="Waste Tag" code={lot.code} subtitle={summary} url={`${SITE_URL}/t/${lot.code}`} />
          <Link href="/tracking" className="btn-ghost w-full">ติดตามรหัสอื่น <ArrowRight size={18} aria-hidden /></Link>
        </aside>
      </div>
    </>
  );
}

function Weights({ lot }: { lot: Lot }) {
  const rows: [string, number | null][] = [
    ["รวมจากรายการที่จุดรับ", lot.items_kg],
    ["ชั่งตอนปิดล็อต", lot.sealed_kg],
    ["ชั่งตอนรถรับ", lot.pickup_kg],
    ["ชั่งตอนเข้าโรงงาน", lot.received_kg],
    ["วัสดุที่ได้คืน", lot.recovered_kg],
  ];
  const max = Math.max(...rows.map(([, v]) => v ?? 0), 0.001);
  return (
    <ul className="space-y-2">
      {rows.map(([label, v], i) => (
        <li key={label}>
          <div className="flex justify-between text-base"><span className="text-muted">{label}</span><span className="font-semibold">{v != null ? formatKg(v) : "รอ…"}</span></div>
          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2">
            <div className={`h-full rounded-full ${i === 4 ? "bg-accent" : "bg-brand"}`} style={{ width: `${((v ?? 0) / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Materials({ lot }: { lot: Lot }) {
  const entries = Object.entries(lot.materials ?? {}).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, kg]) => s + kg, 0);
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Recycle size={16} className="text-brand" aria-hidden /> ผลการแปรรูป</h3>
        {lot.received_kg ? <p className="text-sm">ได้วัสดุคืน <b>{nf((total / lot.received_kg) * 100, 1)}%</b> ของที่รับเข้า</p> : null}
      </div>
      <ul className="space-y-2">
        {entries.map(([name, kg]) => (
          <li key={name}>
            <div className="flex justify-between text-sm"><span>{name}</span><span className="font-semibold">{formatKg(kg)} · {nf((kg / total) * 100, 0)}%</span></div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2"><div className="h-full bg-brand" style={{ width: `${(kg / total) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
      {lot.certificate_no && <p className="text-sm text-muted">เลขใบรับรอง: {lot.certificate_no} · {lot.recycler?.name}</p>}
    </section>
  );
}
