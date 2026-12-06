"use client";

import { QRCodeSVG } from "qrcode.react";
import { useRef, useState } from "react";
import { Check, Copy, Download } from "lucide-react";

/** Dark-green "passport" for a lot or an item: code, QR in a dashed box, copy and download actions. */
export function PassportCard({
  kind,
  code,
  subtitle,
  url,
}: {
  kind: string;
  code: string;
  subtitle?: string;
  url: string;
}) {
  const qrRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the code is visible to copy by hand */
    }
  }

  function download() {
    const svg = qrRef.current?.querySelector("svg");
    if (!svg) return;
    const xml = new XMLSerializer().serializeToString(svg);
    const href = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = `${code}.svg`;
    a.click();
    URL.revokeObjectURL(href);
  }

  return (
    <section className="card overflow-hidden" aria-label={`${kind} ${code}`}>
      <div className="flex items-center justify-between border-b border-line px-5 py-3">
        <h2 className="font-semibold">ป้ายติดตาม</h2>
        <span className="badge-neutral">{kind}</span>
      </div>
      <div className="space-y-4 p-5">
        <div className="rounded-[12px] bg-sidebar px-5 py-4 text-sidebar-ink">
          <p className="text-sm font-semibold text-sidebar-muted">Over-Loop · {kind}</p>
          <p className="mono-code mt-1 text-2xl font-bold">{code}</p>
          {subtitle && <p className="mt-0.5 text-sm text-sidebar-ink/85">{subtitle}</p>}
        </div>
        <div className="grid place-items-center gap-2 rounded-[12px] border-2 border-dashed border-line p-5 text-center">
          <div ref={qrRef} className="rounded-lg bg-white p-2">
            <QRCodeSVG value={url} size={148} level="M" marginSize={0} role="img" aria-label={`QR ${url}`} />
          </div>
          <p className="text-sm text-muted">สแกนเพื่อเปิดหน้าติดตาม หรือกรอกรหัสด้านล่าง</p>
          <p className="mono-code font-bold">{code}</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn-ghost" onClick={download}><Download size={16} aria-hidden /> ดาวน์โหลด QR</button>
          <button type="button" className="btn-ghost" onClick={copy} aria-live="polite">
            {copied ? <><Check size={16} aria-hidden /> คัดลอกแล้ว</> : <><Copy size={16} aria-hidden /> คัดลอกรหัส</>}
          </button>
        </div>
      </div>
    </section>
  );
}
