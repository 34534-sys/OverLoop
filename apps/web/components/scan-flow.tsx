"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Leaf, Lightbulb, LocateFixed, ShieldCheck, Sparkles } from "lucide-react";
import { api, ApiError } from "@/lib/client-api";
import { formatKg } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { tutorialFor } from "@/lib/tutorials";
import { videoLength } from "./tutorial-video";
import type { CaptureGuides } from "@/lib/integrity";
import type { Category, DropPoint, ScanResult } from "@/lib/types";
import { CaptureWizard } from "./capture-wizard";
import { DropPointCard } from "./drop-point-card";
import { IntegrityResult } from "./integrity-result";

/** Public AI check: guided photos → integrity score, route, salvageable parts, nearest drop point. */
export function ScanFlow() {
  const { user } = useAuth();
  const [guides, setGuides] = useState<CaptureGuides | null>(null);
  const [cats, setCats] = useState<Category[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [focusShot, setFocusShot] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api<CaptureGuides>("/capture-guides"), api<Category[]>("/categories")])
      .then(([g, c]) => { setGuides(g); setCats(c); })
      .catch((e) => setLoadError(e instanceof ApiError ? e.message : "โหลดคำแนะนำการถ่ายรูปไม่สำเร็จ"));
  }, []);

  if (loadError) return <p className="card p-6 text-danger">{loadError}</p>;
  if (!guides) return <div className="h-96 animate-pulse rounded-[14px] bg-surface-2" />;

  const names = Object.fromEntries(cats.map((c) => [c.slug, c.name_th]));
  const rubric = result ? guides.categories[result.category_slug] : null;
  const partLabels = Object.fromEntries((rubric?.parts ?? []).map((p) => [p.id, p.label_th]));
  const shotLabels = Object.fromEntries((rubric?.shots ?? []).map((s) => [s.id, s.label_th]));

  return (
    <div className={`grid grid-cols-1 items-start gap-6 ${result ? "lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]" : "mx-auto max-w-xl"}`}>
      <section className="card min-w-0 space-y-5 p-4 sm:p-5">
        <HowTo />
        <CaptureWizard guides={guides} categoryNames={names} focusShot={focusShot}
          onResult={(r) => {
            setResult(r);
            setFocusShot(null);
            requestAnimationFrame(() => {
              if (window.matchMedia("(max-width: 1023px)").matches) document.getElementById("scan-result")?.scrollIntoView({ behavior: "smooth" });
            });
          }} />
      </section>

      <section id="scan-result" aria-live="polite" className="min-w-0 scroll-mt-24 space-y-4">
        {!result ? null : (
          <>
            <div className="card space-y-5 p-5 sm:p-6">
              <div>
                <p className="text-xl font-bold">{result.device_type}{result.brand_model_guess ? ` · ${result.brand_model_guess}` : ""}</p>
                <p className="text-base text-muted">ประเภท: <Link className="underline" href={`/guide/${result.category_slug}`}>{result.category_name}</Link>
                  {result.provider.startsWith("mock") && <span className="badge-neutral ml-2">ผลจำลอง</span>}</p>
              </div>
              {result.rejected_images.length > 0 && (
                <ul className="space-y-1 rounded-[12px] bg-accent-soft p-4 text-base text-accent">
                  {result.rejected_images.map((r) => <li key={r.shot}>{shotLabels[r.shot] ?? r.shot}: {r.message}</li>)}
                </ul>
              )}
              <IntegrityResult result={result} category={result.category_slug} partLabels={partLabels} shotLabels={shotLabels} onRetake={setFocusShot}>
                <dl className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-[12px] bg-surface-2 p-3"><dt className="text-sm text-muted">แต้มโดยประมาณ</dt><dd className="text-xl font-bold text-brand">≈{result.est_points}</dd></div>
                  <div className="rounded-[12px] bg-surface-2 p-3"><dt className="text-sm text-muted">น้ำหนักประมาณ</dt><dd className="font-bold">{formatKg(result.est_weight_kg)}</dd></div>
                  <div className="rounded-[12px] bg-surface-2 p-3"><dt className="flex items-center justify-center gap-1 text-sm text-muted"><Leaf size={14} aria-hidden /> ลด CO₂e</dt><dd className="font-bold">{formatKg(result.est_co2_kg)}</dd></div>
                </dl>
                {result.advice_th && <p className="flex gap-3 rounded-[12px] bg-brand-soft p-4 text-base text-brand-strong"><Lightbulb size={20} className="shrink-0" aria-hidden /> {result.advice_th}</p>}
              </IntegrityResult>
              <p className="text-sm text-muted">ผลจาก AI เป็นการประเมินเบื้องต้น เจ้าหน้าที่จะตรวจซ้ำที่จุดรับ แต้มจริงคิดจากน้ำหนักและสภาพที่ยืนยันแล้ว · ไม่เก็บรูปไว้</p>
            </div>
            <Nearby category={result.category_slug} categoryName={result.category_name} />
            {!user && (
              <div className="card flex items-center justify-between gap-3 p-5">
                <p className="text-base">สมัครสมาชิกเพื่อรับแต้มเมื่อส่งของจริง</p>
                <Link href="/login?next=/me" className="btn-ghost shrink-0">รับบัตรสมาชิก</Link>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

/** Shown above the camera: what to do, what happens to the photos, and what to prepare first. */
function HowTo() {
  return (
    <div className="space-y-3 rounded-[14px] bg-surface-2 p-4">
      <h2 className="flex items-center gap-2 text-lg font-bold text-brand-strong"><Sparkles size={20} className="text-brand" aria-hidden /> ทำอย่างไร</h2>
      {(() => {
        const clip = tutorialFor("scan");
        return clip && <Link href="/help#scan" className="inline-flex min-h-12 items-center font-semibold text-brand underline underline-offset-2">ดูวิดีโอสอน ({videoLength(clip.seconds)})</Link>;
      })()}
      <ol className="list-decimal space-y-2 pl-6 text-base leading-relaxed marker:font-bold marker:text-brand">
        <li>เลือกประเภทอุปกรณ์</li>
        <li>กดปุ่มกล้องใหญ่ ถ่ายทีละมุม (มุมที่มี ★ ต้องถ่าย)</li>
        <li>กด “ประเมิน” แล้วดูว่าควรทำอะไรต่อ</li>
      </ol>
      <p className="flex items-start gap-2 text-base text-success"><ShieldCheck size={20} className="mt-0.5 shrink-0" aria-hidden />ไม่เก็บรูปไว้หลังประเมิน และลบข้อมูลตำแหน่งออกจากรูป</p>
      <p className="text-base">
        เตรียมก่อนส่ง: <Link href="/guide/phone-tablet" className="font-semibold text-brand underline underline-offset-2">ล้างข้อมูลมือถือ</Link>
        {" / "}<Link href="/guide/battery" className="font-semibold text-brand underline underline-offset-2">แยกแบต</Link>
      </p>
    </div>
  );
}

function Nearby({ category, categoryName }: { category: string; categoryName: string }) {
  const [nearby, setNearby] = useState<DropPoint[] | null>(null);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function find() {
    setLocating(true);
    setError(null);
    navigator.geolocation?.getCurrentPosition(
      async (pos) => {
        try {
          const q = new URLSearchParams({ lat: String(pos.coords.latitude), lng: String(pos.coords.longitude), radius_km: "100", category });
          setNearby((await api<DropPoint[]>(`/drop-points/nearby?${q}`)).slice(0, 3));
        } catch (e) {
          setError(e instanceof ApiError ? e.message : "ค้นหาไม่สำเร็จ");
        } finally {
          setLocating(false);
        }
      },
      () => { setLocating(false); setError("ไม่ได้รับอนุญาตให้ใช้ตำแหน่ง"); },
      { timeout: 10000 },
    );
  }

  return (
    <div className="card space-y-3 p-5">
      <h3 className="text-lg font-semibold">จุดรับใกล้ฉัน</h3>
      {!nearby && (
        <button className="btn-ghost w-full" onClick={find} disabled={locating}>
          <LocateFixed size={18} aria-hidden /> {locating ? "กำลังหาตำแหน่ง…" : `หาจุดที่รับ${categoryName}ใกล้ฉัน`}
        </button>
      )}
      {error && <p className="text-base text-danger">{error} — <Link href={`/drop-points?category=${category}`} className="underline">ดูรายการทั้งหมด</Link></p>}
      {nearby?.length === 0 && <p className="text-base text-muted">ไม่พบจุดรับในรัศมี 100 km</p>}
      {nearby?.map((p) => <DropPointCard key={p.slug} p={p} />)}
    </div>
  );
}
