"use client";

import { Printer } from "lucide-react";

export function PrintButton({ label = "พิมพ์คู่มือ (A4)" }: { label?: string }) {
  return (
    <button type="button" className="btn-ghost print:hidden" onClick={() => window.print()}>
      <Printer size={20} aria-hidden /> {label}
    </button>
  );
}
