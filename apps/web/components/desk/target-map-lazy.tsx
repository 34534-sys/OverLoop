"use client";

import dynamic from "next/dynamic";
import type { Target } from "@/lib/types";

const TargetMap = dynamic(() => import("./target-map"), { ssr: false, loading: () => <div className="h-full animate-pulse bg-surface-2" /> });

export function TargetMapLazy({ targets }: { targets: Target[] }) {
  return <TargetMap targets={targets} />;
}
