import type { Metadata } from "next";
import { ArrowLeft, MapPin, ScanLine, TriangleAlert } from "lucide-react";
import { CategoryTile } from "@/components/icons";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import Markdown from "react-markdown";
import { getCategory } from "@/lib/server-api";

export async function generateMetadata({ params }: PageProps<"/guide/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const c = await getCategory(slug);
  if (!c) return { title: "ไม่พบหมวดหมู่" };
  return {
    title: `วิธีทิ้ง${c.name_th}อย่างถูกวิธี`,
    description: `${c.summary_th} — วิธีเตรียมก่อนส่ง ข้อควรระวัง และสะสม ${c.points_per_kg} แต้มต่อกิโลกรัม`,
    alternates: { canonical: `/guide/${c.slug}` },
  };
}

async function Guide({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const c = await getCategory(slug);
  if (c === null) notFound();
  if (c === undefined) return <div className="card p-6" role="status">
    <h1 className="text-xl font-semibold">ยังเปิดคู่มือหน้านี้ไม่ได้</h1>
    <p className="mt-2 text-sm text-muted">ระบบขัดข้องชั่วคราว กรุณาลองใหม่ หรือเลือกอุปกรณ์จากหน้าคู่มือทั้งหมด</p>
    <div className="mt-4 flex flex-wrap gap-3"><form action={`/guide/${encodeURIComponent(slug)}`}><button type="submit" className="btn-primary">ลองใหม่</button></form><Link href="/guide" className="btn-ghost">คู่มือทั้งหมด</Link></div>
  </div>;
  return (
    <article className="space-y-6">
      <Link href="/guide" className="inline-flex items-center gap-1 text-sm text-muted hover:text-brand"><ArrowLeft size={14} aria-hidden /> คู่มือทั้งหมด</Link>
      <header className="flex items-center gap-4">
        <CategoryTile slug={c.slug} size={64} className={c.hazardous ? "bg-danger-soft text-danger" : ""} />
        <div>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">เตรียม{c.name_th}ก่อนส่ง</h1>
          <p className="text-muted">{c.summary_th}</p>
        </div>
      </header>
      {c.hazardous && (
        <div className="flex items-start gap-3 rounded-2xl bg-danger-soft p-4 text-sm text-danger" role="alert">
          <TriangleAlert size={18} className="shrink-0" aria-hidden /> ประเภทนี้มีสารหรือความเสี่ยงอันตราย ห้ามทิ้งรวมกับขยะทั่วไป และควรแยกบรรจุก่อนนำไปส่ง
        </div>
      )}
      <div className="card prose-eco p-6" aria-label="วิธีเตรียมอุปกรณ์">
        <Markdown>{c.handling_guide_md ?? ""}</Markdown>
      </div>
      <div className="flex flex-wrap gap-3">
        <Link href={`/drop-points?category=${c.slug}`} className="btn-primary btn-lg"><MapPin size={20} aria-hidden /> หาจุดที่รับ{c.name_th}</Link>
        <Link href="/scan" className="btn-ghost btn-lg"><ScanLine size={20} aria-hidden /> ให้ AI ช่วยประเมิน</Link>
      </div>
      <details className="card p-5 text-sm">
        <summary className="cursor-pointer font-semibold">ดูแต้มและตัวเลขโดยประมาณ</summary>
        <p className="mt-2 text-muted">แต้มจริงขึ้นกับน้ำหนักและสภาพที่เจ้าหน้าที่ตรวจเมื่อส่งของ</p>
        <dl className="mt-4 grid grid-cols-3 gap-3">
          <div><dt className="text-muted">แต้ม/กก.</dt><dd className="text-lg font-semibold tabular-nums">{c.points_per_kg}</dd></div>
          <div><dt className="text-muted">แต้ม/ชิ้น</dt><dd className="text-lg font-semibold tabular-nums">{c.points_per_item}</dd></div>
          <div><dt className="text-muted">CO₂e/กก.</dt><dd className="text-lg font-semibold tabular-nums">{c.co2_factor} kg</dd></div>
        </dl>
      </details>
    </article>
  );
}

export default function GuideDetailPage({ params }: PageProps<"/guide/[slug]">) {
  return (
    <div className="mx-auto max-w-3xl px-4 pt-6">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-2xl bg-surface-2" />}>
        <Guide params={params} />
      </Suspense>
    </div>
  );
}
