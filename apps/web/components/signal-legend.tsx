import { KIND_COLOR } from "@/lib/signals";

/** Colours always come with words (never colour alone). */
export function SignalLegend({ className = "" }: { className?: string }) {
  const items: [string, string][] = [[KIND_COLOR.fire, "ไฟจากดาวเทียม"], [KIND_COLOR.report, "มีคนแจ้ง"], [KIND_COLOR.closed, "ตรวจแล้ว ปิดเรื่อง"]];
  return (
    <ul className={`flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted ${className}`} aria-label="ความหมายของสี">
      {items.map(([c, l]) => <li key={l} className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full" style={{ background: c }} aria-hidden />{l}</li>)}
    </ul>
  );
}
