import Link from "next/link";
import { useId } from "react";
import { CalendarClock, Camera, ChevronDown, MapPin, TriangleAlert, UserCheck, Wrench } from "lucide-react";
import { ROUTE_LABEL, type IntegrityResultData, type Route } from "@/lib/integrity";

/** Ring gauge for the 0–100 integrity score with the letter grade in the middle. */
export function IntegrityGauge({ score, grade, size = 132 }: { score: number; grade: string; size?: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const color = score >= 80 ? "var(--brand)" : score >= 50 ? "var(--info)" : score >= 25 ? "var(--accent)" : "var(--danger)";
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" role="img" aria-label={`คะแนนความสมบูรณ์ ${score} จาก 100 เกรด ${grade}`}>
      <circle cx="60" cy="60" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="12" />
      <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="12" strokeLinecap="round"
        strokeDasharray={`${(score / 100) * c} ${c}`} transform="rotate(-90 60 60)" />
      <text x="60" y="58" textAnchor="middle" fontSize="30" fontWeight="700" fill="var(--text)">{score}</text>
      <text x="60" y="80" textAnchor="middle" fontSize="13" fill="var(--muted)">เกรด {grade}</text>
    </svg>
  );
}

/** Plain-Thai next step per route; every route ends at a drop point. */
const NEXT_STEP: Record<Route, string> = {
  reuse: "เครื่องยังใช้ได้ดี นำไปส่งที่จุดรับ เจ้าหน้าที่จะส่งต่อให้คนที่ใช้ต่อ",
  repair: "ซ่อมแล้วใช้ต่อได้ นำไปส่งที่จุดรับ เจ้าหน้าที่จะส่งให้ร้านซ่อม",
  harvest: "ตัวเครื่องเสียมาก แต่ชิ้นส่วนบางอย่างยังใช้ได้ นำไปส่งที่จุดรับ เราจะถอดไปซ่อมเครื่องอื่น",
  recycle: "นำไปส่งที่จุดรับ เพื่อแยกวัสดุไปรีไซเคิลอย่างถูกวิธี",
  hazardous: "ห้ามทิ้งรวมกับขยะทั่วไป ใส่ถุงแยกแล้วนำไปส่งที่จุดรับโดยเร็ว",
};

/** Categories whose devices can hold personal data: remind people to wipe them first. */
const STORES_DATA = new Set(["phone-tablet", "computer"]);

/** Below this the AI is guessing; say so in plain words instead of showing a number. */
const UNSURE = 0.6;

export function IntegrityResult({
  result,
  partLabels,
  shotLabels,
  category,
  onRetake,
  children,
}: {
  result: IntegrityResultData;
  partLabels: Record<string, string>;
  shotLabels: Record<string, string>;
  /** Device category slug, so the drop-point search only shows places that take it. */
  category?: string;
  onRetake?: (shot: string) => void;
  /** Extra numbers (points, weight, CO₂e) shown inside "รายละเอียด". */
  children?: React.ReactNode;
}) {
  const headingId = useId();
  const route = ROUTE_LABEL[result.route];
  // Biggest deductions first; "not seen" notes (0 points) last.
  const reasons = [...result.explanation].sort((a, b) => (a.points === 0 ? 1 : 0) - (b.points === 0 ? 1 : 0) || a.points - b.points);
  const pct = Math.round(result.completeness * 100);
  const unsure = [...new Set([
    ...(result.needs_check ?? []),
    ...(result.observations ?? []).filter((o) => o.state !== "unseen" && o.confidence != null && o.confidence < UNSURE).map((o) => o.part),
  ].map((part) => partLabels[part] ?? part))];
  const hazardous = result.route === "hazardous" || result.hazards.length > 0;
  const findHref = category ? `/drop-points?category=${encodeURIComponent(category)}` : "/drop-points";

  return (
    <div className="space-y-5">
      <section aria-labelledby={headingId} className={`space-y-4 rounded-[16px] border-2 p-5 ${hazardous ? "border-danger bg-danger-soft" : "border-brand-strong bg-surface"}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={headingId} className="rounded-full bg-brand-soft px-3 py-1 text-sm font-semibold text-brand-strong">ทำอะไรต่อ</h3>
        </div>
        <p className="text-[22px] leading-snug font-bold text-brand-strong">{route.label}</p>
        <p className="text-lg leading-relaxed text-muted">{NEXT_STEP[result.route]}</p>

        {result.hazards.length > 0 && (
          <div className="flex gap-3 rounded-[12px] bg-surface p-4 text-base text-danger" role="alert">
            <TriangleAlert size={22} className="shrink-0" aria-hidden />
            <div>
              <p className="font-semibold">ระวัง: {result.hazards.join(", ")}</p>
              <p>อย่าชาร์จ เจาะ หรือบีบ</p>
            </div>
          </div>
        )}

        {unsure.length > 0 && (
          <p className="flex gap-3 rounded-[12px] bg-surface p-4 text-base">
            <UserCheck size={22} className="shrink-0 text-info" aria-hidden />
            <span>AI ยังไม่แน่ใจเรื่อง <b>{unsure.join(", ")}</b> — เจ้าหน้าที่จะตรวจซ้ำที่จุดรับ</span>
          </p>
        )}

        <Link href={findHref} className="btn-primary btn-lg w-full">
          <MapPin size={22} aria-hidden /> หาจุดรับใกล้ฉัน
        </Link>
        <Link href={findHref} className="btn-secondary w-full">
          <CalendarClock size={20} aria-hidden /> นัดส่งล่วงหน้า
        </Link>
      </section>

      {category && STORES_DATA.has(category) && (
        <aside role="note" aria-label="ก่อนส่ง" className="flex gap-3 rounded-[14px] bg-accent-soft p-4 text-base text-accent">
          <TriangleAlert size={22} className="shrink-0" aria-hidden />
          <div className="space-y-1">
            <p className="font-semibold">ก่อนส่ง</p>
            <p>สำรองรูปและข้อมูล ออกจากบัญชี Google หรือ iCloud แล้วรีเซ็ตเครื่อง ถอดซิมกับเมมโมรีการ์ด</p>
            <Link href={`/guide/${category}`} className="font-semibold underline underline-offset-2">ดูวิธีล้างข้อมูลทีละขั้น</Link>
          </div>
        </aside>
      )}

      {result.needs_more_shots.length > 0 && (
        <div className="space-y-2">
          <p className="text-base text-muted">อยากให้ผลแม่นขึ้น? ถ่ายเพิ่มอีกมุม:</p>
          <div className="flex flex-wrap gap-2">
            {result.needs_more_shots.map((s) => (
              <button key={s} type="button" className="btn-ghost" onClick={() => onRetake?.(s)} aria-label={`ถ่ายเพิ่ม: ${shotLabels[s] ?? s}`}>
                <Camera size={18} aria-hidden /> {shotLabels[s] ?? s}
              </button>
            ))}
          </div>
        </div>
      )}

      <details className="group rounded-[16px] border border-line">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-2 rounded-[16px] px-4 text-base font-semibold">
          รายละเอียด
          <span className="text-sm font-normal text-muted">คะแนน เกรด และเหตุผล</span>
          <ChevronDown size={20} className="transition group-open:rotate-180" aria-hidden />
        </summary>
        <div className="space-y-5 border-t border-line p-4">
          <div className="flex flex-wrap items-center gap-5">
            <IntegrityGauge score={result.integrity_score} grade={result.grade} />
            <p className="min-w-0 flex-1 text-base text-muted">{route.desc}</p>
          </div>

          {reasons.length > 0 && (
            <section className="space-y-2">
              <h4 className="text-base font-semibold">ทำไมได้คะแนนนี้</h4>
              <ul aria-label="ทำไมได้คะแนนนี้" className="divide-y divide-line rounded-[12px] border border-line">
                {reasons.map((e) => (
                  <li key={e.part} className="flex items-center justify-between gap-3 px-4 py-3 text-base">
                    <span className={e.points === 0 ? "text-muted" : ""}>{e.text}</span>
                    {e.points !== 0 && <span className="font-semibold tabular-nums text-danger">{e.points}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {result.salvageable_parts.length > 0 && (
            <section className="space-y-2">
              <h4 className="flex items-center gap-2 text-base font-semibold"><Wrench size={18} className="text-brand" aria-hidden /> ชิ้นส่วนที่ยังใช้ได้ — ส่งต่อร้านซ่อมได้</h4>
              <ul className="flex flex-wrap gap-2">
                {result.salvageable_parts.map((p) => <li key={p} className="badge-good py-1.5">{partLabels[p] ?? p}</li>)}
              </ul>
            </section>
          )}

          <section className="space-y-2">
            <div className="flex justify-between text-sm text-muted">
              <span>ความครบถ้วนของการประเมิน</span>
              <span className="tabular-nums">{pct}%</span>
            </div>
            <div className="h-2.5 overflow-hidden rounded-full bg-surface-2">
              <div className={`h-full rounded-full ${pct >= 60 ? "bg-brand" : "bg-accent"}`} style={{ width: `${pct}%` }} />
            </div>
          </section>
          {children}
        </div>
      </details>
    </div>
  );
}
