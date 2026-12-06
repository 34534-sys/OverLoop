import type { Metadata } from "next";
import { ArrowLeft, Clock, Navigation, Phone } from "lucide-react";
import { CategoryIcon } from "@/components/icons";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getCategories, getDropPoint, SITE_URL } from "@/lib/server-api";
import { DAY_TH, directionsUrl, openingStatus, summarizeHours } from "@/lib/format";
import { LoadBar } from "@/components/drop-point-card";
import { MiniMap } from "@/components/mini-map";
import { DropAppointmentForm } from "@/components/drop-appointment-form";

export async function generateMetadata({ params }: PageProps<"/drop-points/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const p = await getDropPoint(slug);
  if (!p) return { title: "ไม่พบจุดรับคืน" };
  return {
    title: `${p.name} — จุดรับคืนขยะอิเล็กทรอนิกส์ ${p.district}`,
    description: `${p.name} ${p.address} ${p.district} ${p.province} · ${summarizeHours(p.opening_hours).join(", ")}`,
    alternates: { canonical: `/drop-points/${p.slug}` },
  };
}

async function Detail({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [p, cats] = await Promise.all([getDropPoint(slug), getCategories()]);
  if (!p) notFound();
  const accepted = cats.filter((c) => p.categories.includes(c.slug));
  const status = openingStatus(p.opening_hours, p.open_now);
  const notAccepted = cats.filter((c) => !p.categories.includes(c.slug));

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "RecyclingCenter",
    name: p.name,
    url: `${SITE_URL}/drop-points/${p.slug}`,
    telephone: p.phone || undefined,
    address: {
      "@type": "PostalAddress",
      streetAddress: p.address,
      addressLocality: p.district,
      addressRegion: p.province,
      addressCountry: "TH",
    },
    geo: { "@type": "GeoCoordinates", latitude: p.lat, longitude: p.lng },
    openingHoursSpecification: p.opening_hours.map((h) => ({
      "@type": "OpeningHoursSpecification",
      dayOfWeek: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][h.day],
      opens: h.open,
      closes: h.close,
    })),
  };

  return (
    <article className="grid gap-6 lg:grid-cols-[1fr_400px]">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <div className="space-y-6">
        <header className="space-y-2">
          <Link href="/drop-points" className="inline-flex min-h-12 items-center gap-1 text-base text-muted hover:text-brand"><ArrowLeft size={18} aria-hidden /> จุดรับคืนทั้งหมด</Link>
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{p.name}</h1>
          <p className="text-base text-muted">{p.address} เขต/อำเภอ{p.district} {p.province}</p>
          <p className={`flex items-center gap-2 text-lg font-semibold ${status.open ? "text-brand-strong" : ""}`}>
            <Clock size={20} className={status.open ? "text-brand" : "text-muted"} aria-hidden /> {status.label}
          </p>
          <section aria-labelledby="hours-title" className="card p-4">
            <h2 id="hours-title" className="mb-2 text-lg font-bold">เวลาเปิด</h2>
            <table className="w-full text-base">
              <tbody>
                {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                  const h = p.opening_hours.find((x) => x.day === d);
                  return (
                    <tr key={d} className="border-b border-line last:border-0">
                      <th scope="row" className="py-2 text-left font-normal">{DAY_TH[d]}</th>
                      <td className={`py-2 text-right ${h ? "font-semibold" : "text-muted"}`}>{h ? `${h.open}–${h.close} น.` : "ปิด"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        </header>
        <div className="flex flex-wrap gap-3">
          <a href={directionsUrl(p.lat, p.lng)} target="_blank" rel="noopener" className="btn-primary btn-lg"><Navigation size={18} aria-hidden /> นำทางด้วย Google Maps</a>
          {p.phone && <a href={`tel:${p.phone}`} className="btn-ghost btn-lg"><Phone size={18} aria-hidden /> {p.phone}</a>}
        </div>
        <section className="card space-y-3 p-5">
          <h2 className="font-bold">ประเภทที่รับ</h2>
          <ul className="flex flex-wrap gap-2">
            {accepted.map((c) => (
              <li key={c.slug}>
                <Link href={`/guide/${c.slug}`} className="badge-good py-1.5 text-sm"><CategoryIcon slug={c.slug} size={14} /> {c.name_th}</Link>
              </li>
            ))}
          </ul>
          {notAccepted.length > 0 && (
            <p className="text-sm text-muted">ไม่รับ: {notAccepted.map((c) => c.name_th).join(", ")}</p>
          )}
        </section>
        <section className="card space-y-3 p-5">
          <h2 className="font-bold">รับของได้อีกไหม</h2>
          <LoadBar percent={p.load_percent} />
          <p className="text-sm text-muted">อัปเดตทุกครั้งที่เจ้าหน้าที่รับของ · ความจุรวม {p.capacity_kg.toLocaleString("th-TH")} kg</p>
        </section>
      </div>
      <aside className="space-y-4">
        {p.active && accepted.length > 0 && <DropAppointmentForm point={p} categories={accepted} />}
        <MiniMap lat={p.lat} lng={p.lng} />
      </aside>
    </article>
  );
}

export default function DropPointPage({ params }: PageProps<"/drop-points/[slug]">) {
  return (
    <div className="mx-auto max-w-6xl px-4 pt-6">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-2xl bg-surface-2" />}>
        <Detail params={params} />
      </Suspense>
    </div>
  );
}
