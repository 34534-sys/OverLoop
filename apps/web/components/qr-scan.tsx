"use client";

import { Camera } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/** Camera QR scanning where the browser supports BarcodeDetector (Chrome/Android). Renders nothing elsewhere. */
export function QrScanButton({
  onCode,
  label = <Camera size={18} aria-hidden />,
  ariaLabel = "สแกน QR",
  className = "btn-ghost",
}: {
  onCode: (code: string) => void;
  label?: React.ReactNode;
  ariaLabel?: string;
  className?: string;
}) {
  const supported = useSyncExternalStore(
    () => () => {},
    () => "BarcodeDetector" in window,
    () => false,
  );
  const [open, setOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!open) return;
    let stream: MediaStream | null = null;
    let raf = 0;
    let stopped = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (!videoRef.current) return;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        // @ts-expect-error BarcodeDetector is not in TS DOM lib yet
        const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
        const tick = async () => {
          if (stopped || !videoRef.current) return;
          const codes = await detector.detect(videoRef.current).catch(() => []);
          const v = codes[0]?.rawValue as string | undefined;
          if (v) {
            onCode(v);
            setOpen(false);
            return;
          }
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        setOpen(false);
      }
    })();
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [open, onCode]);

  if (!supported) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} aria-label={ariaLabel}>{label}</button>
      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-4" onClick={() => setOpen(false)}>
          <div className="w-full max-w-sm space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="relative">
              <video ref={videoRef} className="aspect-square w-full rounded-2xl object-cover" muted playsInline />
              <div className="pointer-events-none absolute inset-10 rounded-2xl border-4 border-white/70" />
            </div>
            <button className="btn-ghost w-full bg-surface" onClick={() => setOpen(false)}>ยกเลิก</button>
          </div>
        </div>
      )}
    </>
  );
}
