"use client";

import dynamic from "next/dynamic";
import type { PublicCell } from "@/lib/types";

const SignalMap = dynamic(() => import("./signal-map"), {
  ssr: false,
  loading: () => <div className="h-full min-h-[320px] animate-pulse bg-surface-2" />,
});

export function SignalMapLazy({ cells, height }: { cells: PublicCell[]; height?: number }) {
  return <SignalMap cells={cells} height={height} />;
}
