"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client-api";
import { CASE_LABEL } from "@/lib/desk";
import type { RadarCase } from "@/lib/types";

export function CasesList() {
  const [cases, setCases] = useState<RadarCase[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<{ cases: RadarCase[] }>("/radar/cases").then((r) => setCases(r.cases), (e: Error) => setError(e.message)); }, []);
  if (error) return <p role="alert" className="rounded-[12px] bg-danger-soft p-4 text-base text-danger">{error}</p>;
  if (!cases) return <div className="h-64 animate-pulse rounded-[20px] bg-surface-2" />;
  if (cases.length === 0) return <p className="card p-6 text-center text-base text-muted" role="status">ยังไม่มีเคส เปิดเคสได้จากหน้าเรดาร์</p>;
  return (
    <ul className="divide-y divide-line rounded-[14px] border border-line bg-surface">
      {cases.map((c) => (
        <li key={c.code}><Link href={`/desk/cases/${c.code}`} className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-surface-2">
          <span><span className="mono-code font-semibold">{c.code}</span><span className="block text-sm text-muted">จ.{c.province} · อัปเดต {new Date(c.updated_at).toLocaleDateString("th-TH")}</span></span>
          <span className={`badge ${c.status === "found" ? "bg-signal-soft text-signal-strong" : c.status === "inspecting" ? "bg-accent-soft text-accent" : "bg-surface-2 text-muted"}`}>{CASE_LABEL[c.status]}</span>
        </Link></li>
      ))}
    </ul>
  );
}
