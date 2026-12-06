"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, Camera } from "lucide-react";
import { parseAnyCode } from "@/lib/lots";
import { QrScanButton } from "./qr-scan";

/** One box for both codes: IT-… opens the item page, WT-… the lot page. */
export function TrackingForm() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState(false);
  const go = (raw: string) => {
    const c = parseAnyCode(raw);
    if (c) {
      setError(false);
      router.push(c.kind === "item" ? `/i/${c.code}` : `/t/${c.code}`);
    } else {
      setError(true);
    }
  };
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); go(code); }}>
      <label htmlFor="tracking-code" className="block text-base font-semibold">รหัสบนใบรับหรือป้าย</label>
      <input id="tracking-code" className="input mono-code min-h-14 text-xl uppercase" placeholder="เช่น IT-7K3P-9QX2" value={code} autoComplete="off"
        onChange={(e) => { setCode(e.target.value); setError(false); }} aria-invalid={error} aria-describedby={error ? "tracking-error" : undefined} />
      <div className="flex gap-2 *:flex-1">
        <QrScanButton onCode={go} ariaLabel="สแกน QR" label={<><Camera size={20} aria-hidden /> สแกน QR</>} />
        <button className="btn-primary">ติดตาม <ArrowRight size={20} aria-hidden /></button>
      </div>
      {error && <p id="tracking-error" role="alert" className="text-base text-danger">ไม่พบรูปแบบรหัสนี้ ลองตรวจรหัสบนใบรับอีกครั้ง เช่น IT-7K3P-9QX2</p>}
    </form>
  );
}
