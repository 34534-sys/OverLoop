import type { RiskReason, ShadowScore, SignalView } from "@/lib/types";
import { SatelliteLabel } from "./satellite-label";

const fmt = (iso: string) => new Date(iso).toLocaleString("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Score breakdown: which reasons add how many points. */
export function Reasons({ reasons }: { reasons: RiskReason[] }) {
  const max = Math.max(...reasons.map((r) => r.points), 1);
  return (
    <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4">
      <h2 className="text-lg font-bold">ทำไมจุดนี้อยู่ในรายการ</h2>
      <ul className="space-y-3">
        {reasons.map((r) => (
          <li key={r.kind} className="space-y-1">
            <div className="flex items-baseline justify-between gap-3"><strong>{r.label}</strong><span className="font-bold tabular-nums">{r.points}</span></div>
            <span className="block h-2.5 overflow-hidden rounded-full bg-surface-2" aria-hidden><span className="block h-full rounded-full bg-signal" style={{ width: `${(r.points / max) * 100}%` }} /></span>
            <p className="text-sm text-muted">{r.text}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Every signal behind the score, newest first, with its source. */
export function Evidence({ signals }: { signals: SignalView[] }) {
  return (
    <section className="space-y-3 rounded-[16px] border border-line bg-surface p-4">
      <h2 className="text-lg font-bold">หลักฐานเรียงตามเวลา</h2>
      <ol className="space-y-3">
        {signals.map((s) => (
          <li key={s.id} className="grid grid-cols-[110px_1fr] gap-3 text-base">
            <span className="text-right text-sm text-muted">{fmt(s.occurred_at)}</span>
            <span>
              <strong className="block">{s.label}{s.night ? " · กลางคืน" : ""}</strong>
              <span className="text-sm text-muted">{s.reason}{s.distance_m !== null && s.distance_m >= 0 ? ` · ห่าง ${Math.round(s.distance_m)} ม.` : ""}</span>
              {s.model && <span className="block text-sm text-brand">ที่มา: {s.model}</span>}
              {s.satellite && <div className="mt-2 rounded-[10px] border border-line bg-surface-2 p-3 text-sm">
                <p className="font-semibold">ภาพก่อน/หลัง · {s.satellite.index} {s.satellite.delta.toFixed(3)}</p>
                <p>ความละเอียด {s.satellite.resolution_m} ม. · พิกเซลที่เมฆ/เงาบัง {Math.round(s.satellite.cloud_cover * 100)}%</p>
                {s.satellite.before_preview && s.satellite.after_preview &&
                  <div className="mt-2 grid gap-2 sm:grid-cols-2">
                    <figure><img className="aspect-square w-full rounded-lg object-cover" alt="ภาพดาวเทียมก่อนเกิดการเปลี่ยนแปลง" src={`data:image/jpeg;base64,${s.satellite.before_preview}`} /><figcaption>ก่อน · Sentinel-2</figcaption></figure>
                    <figure><img className="aspect-square w-full rounded-lg object-cover" alt="ภาพดาวเทียมหลังเกิดการเปลี่ยนแปลง" src={`data:image/jpeg;base64,${s.satellite.after_preview}`} /><figcaption>หลัง · Sentinel-2</figcaption></figure>
                  </div>}
                <p className="text-muted">การเปลี่ยนแปลงของพื้นที่เป็นสัญญาณให้ตรวจเพิ่ม ไม่ใช่ผลยืนยันการกระทำผิด</p>
                <div className="mt-1 flex flex-wrap gap-3">
                  <a className="text-brand underline" href={`https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/${encodeURIComponent(s.satellite.before_id)}`} target="_blank" rel="noopener noreferrer">ข้อมูลภาพก่อน</a>
                  <a className="text-brand underline" href={`https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/${encodeURIComponent(s.satellite.after_id)}`} target="_blank" rel="noopener noreferrer">ข้อมูลภาพหลัง</a>
                </div>
              </div>}
              {s.satellite && <SatelliteLabel signalId={s.id} />}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

const INPUT_LABEL: Record<string, string> = { photos: "รูปจากผู้แจ้ง", text: "เรื่องที่เล่า", satellite: "ภาพดาวเทียม", signals: "สัญญาณในระบบ" };

const signedPoints = (delta: number) => {
  const n = Math.round(delta * 100);
  return n === 0 ? "0" : n > 0 ? `+${n}` : `−${-n}`;
};

/** Offline multimodal score in shadow mode: shown for comparison, never used to order the queue. */
export function ShadowScoreBox({ score }: { score?: ShadowScore | null }) {
  if (!score) return null;
  return (
    <section aria-labelledby="shadow-score-title" className="space-y-2 rounded-[16px] border border-dashed border-line bg-surface-2 p-4 text-base print:hidden">
      <h2 id="shadow-score-title" className="text-lg font-bold">คะแนนทดลองจากโมเดล (ยังไม่ใช้จัดคิว)</h2>
      <p className="flex flex-wrap items-baseline gap-2">
        <strong className="text-2xl tabular-nums">{Math.round(score.p_confirmed * 100)}%</strong>
        <span className="text-muted">โอกาสที่ตรวจแล้วจะพบเหตุจริง จากข้อมูลก่อนเปิดเคส</span>
      </p>
      {score.reasons?.length > 0 && (
        <ul className="space-y-1">
          {score.reasons.map((r) => (
            <li key={r.modality} className="flex justify-between gap-3">
              <span>{r.label}</span>
              <span className="tabular-nums">{signedPoints(r.delta)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted">ข้อมูลที่ใช้: {score.inputs_present.map((i) => INPUT_LABEL[i] ?? i).join(" · ")} · โมเดล {score.model_version}</p>
      <p className="text-sm text-muted">ตัวเลขนี้ช่วยเลือกว่าจะตรวจที่ไหนก่อน ไม่ใช่ผลยืนยันการกระทำผิด เจ้าหน้าที่เป็นผู้ตัดสิน</p>
    </section>
  );
}
