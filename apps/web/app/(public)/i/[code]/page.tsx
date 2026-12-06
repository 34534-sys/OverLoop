import type { Metadata } from "next";
import { safeDecode } from "@/lib/lots";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ArrowRight, CalendarDays, CircleCheck, Circle, MapPin } from "lucide-react";
import { CONDITION_LABEL, formatDate } from "@/lib/format";
import { formatItemCode, itemStage, itemSubtitle } from "@/lib/lots";
import { PART_STATUS, partJourney, type PublicPart } from "@/lib/parts";
import { getItem, SITE_URL } from "@/lib/server-api";
import { PageHeader } from "@/components/page-header";
import { PassportCard } from "@/components/passport-card";
import { CategoryTile } from "@/components/icons";
import { AuditorDetails, PlainTimeline, StatusBadge, StreamBadge } from "@/components/lot-ui";

export async function generateMetadata({ params }: PageProps<"/i/[code]">): Promise<Metadata> {
  const { code } = await params;
  return {
    title: `ป้ายสินค้า ${formatItemCode(safeDecode(code).toUpperCase())}`,
    description: "ติดตามขยะอิเล็กทรอนิกส์รายชิ้นจากจุดรับคืนถึงโรงงานรีไซเคิล",
    robots: { index: false, follow: true },
  };
}

export default function ItemPage({ params }: PageProps<"/i/[code]">) {
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 pt-8">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-[20px] bg-surface-2" />}>
        <Item params={params} />
      </Suspense>
    </div>
  );
}


async function Item({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const item = await getItem(safeDecode(code));
  if (!item) notFound();
  const cond = CONDITION_LABEL[item.condition];
  const stage = itemStage(item.lot);

  return (
    <>
      <PageHeader kicker="ติดตามของ" title="ของชิ้นนี้ไปถึงไหนแล้ว" />

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_340px]">
      <div className="space-y-5">
      <section className="card space-y-4 p-5 sm:p-6" aria-label="ของชิ้นนี้">
        <div className="flex items-center gap-4">
          <CategoryTile slug={item.category_slug} size={56} />
          <div className="min-w-0">
            <p className="text-xl font-semibold">{item.description}</p>
            <p className="text-base text-muted">{itemSubtitle(item)}</p>
          </div>
        </div>
        <p className="flex flex-wrap items-center gap-x-4 gap-y-2 text-base">
          <span className="inline-flex items-center gap-2"><MapPin size={20} className="text-muted" aria-hidden /> <Link href={`/drop-points/${item.drop_point_slug}`} className="underline underline-offset-2 hover:text-brand">{item.drop_point_name}</Link></span>
          <span className="inline-flex items-center gap-2"><CalendarDays size={20} className="text-muted" aria-hidden /> {formatDate(item.received_at)}</span>
        </p>
        <div className="flex flex-wrap gap-2">
          {item.part ? <span className={PART_STATUS[item.part.status].tone}>อะไหล่ · {PART_STATUS[item.part.status].label}</span> : item.reuse ? <span className="badge-good">ส่งต่อทั้งเครื่อง</span> : <span className={cond.tone}>{cond.label}</span>}
          {item.lot?.stream === "hazardous" && <StreamBadge stream={item.lot.stream} />}
        </div>
      </section>

      {item.part && <PartSection part={item.part} sourceCode={item.source_code ?? null} />}
      {item.reuse && <section className="card space-y-4 p-5 sm:p-6" aria-labelledby="reuse-title">
        <h2 id="reuse-title" className="text-xl font-bold">ส่งต่อให้คนใช้ต่อ</h2>
        <PlainTimeline status={item.reuse.received_at ? "completed" : "in_transit"} last="ส่งต่อใช้ต่อ" />
        <p className="text-base">ส่งมอบให้ {item.reuse.partner} เมื่อ {formatDate(item.reuse.handed_over_at)}</p>
        <p className="rounded-[12px] bg-brand-soft p-4 text-base text-brand-strong">{item.reuse.received_at ? `พาร์ทเนอร์ยืนยันรับเครื่องแล้ว · ${formatDate(item.reuse.received_at)}` : "รอพาร์ทเนอร์ยืนยันรับเครื่อง"}</p>
        {item.reuse.outcome && <p className="badge-good">ผลที่ตรวจยืนยันแล้ว: {{ repaired: "ซ่อมแล้ว", reused: "นำกลับใช้ซ้ำ", donated: "บริจาคเพื่อใช้ซ้ำ", unrepairable: "ซ่อมไม่ได้" }[item.reuse.outcome] ?? item.reuse.outcome}</p>}
      </section>}
      {!item.part && !item.reuse && <section className="card space-y-5 p-5 sm:p-6" aria-labelledby="now-title">
        <h2 id="now-title" className="text-xl font-bold">สถานะตอนนี้</h2>
        {stage.status && stage.status !== "cancelled" && <PlainTimeline status={stage.status} last={item.condition === "repairable" || item.condition === "reusable" ? "ส่งรีไซเคิล/ซ่อม" : "ส่งรีไซเคิล"} />}
        <p className="rounded-[12px] bg-brand-soft p-4 text-base text-brand-strong">{stage.message}</p>
      </section>}

      <AuditorDetails>
        <div className="space-y-3 p-5 text-base">
          <p>รหัสป้าย <span className="mono-code font-bold">{formatItemCode(item.code)}</span></p>
          {stage.status && <p>สถานะล็อต: <StatusBadge status={stage.status} /></p>}
          {item.lot && (
            <Link href={`/t/${item.lot.code}`} className="btn-ghost w-full">
              ดูเส้นทางและน้ำหนักของล็อต <span className="mono-code">{item.lot.code}</span> <ArrowRight size={18} aria-hidden />
            </Link>
          )}
        </div>
      </AuditorDetails>
      </div>

      <aside className="space-y-4 lg:sticky lg:top-24">
        <PassportCard kind="ป้ายรายชิ้น" code={formatItemCode(item.code)} subtitle={item.description} url={`${SITE_URL}/i/${item.code}`} />
        <Link href="/tracking" className="btn-ghost w-full">ติดตามรหัสอื่น <ArrowRight size={18} aria-hidden /></Link>
      </aside>
      </div>
    </>
  );
}

/** A harvested part: where it is on its way back into use. */
function PartSection({ part, sourceCode }: { part: PublicPart; sourceCode: string | null }) {
  const j = partJourney(part);
  return (
    <section className="card space-y-5 p-5 sm:p-6">
      <h2 className="text-xl font-bold">เส้นทางของชิ้นส่วนนี้</h2>
      <ol className="grid gap-3 sm:grid-cols-4">
        {j.steps.map((s) => (
          <li key={s.label} className={`flex items-center gap-2 text-base ${s.done ? "font-semibold text-brand-strong" : "text-muted"}`}>
            {s.done ? <CircleCheck size={18} aria-hidden /> : <Circle size={18} aria-hidden />} {s.label}
            <span className="sr-only">{s.done ? "(เสร็จแล้ว)" : "(ยังไม่ถึง)"}</span>
          </li>
        ))}
      </ol>
      <p className="rounded-[12px] bg-brand-soft p-4 text-base text-brand-strong">{j.message}{part.used_at && ` · ${formatDate(part.used_at)}`}</p>
      {sourceCode && (
        <Link href={`/i/${sourceCode}`} className="btn-ghost w-full">
          ดูเครื่องต้นทาง <span className="mono-code">{formatItemCode(sourceCode)}</span> <ArrowRight size={16} aria-hidden />
        </Link>
      )}
    </section>
  );
}
