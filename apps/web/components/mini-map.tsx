"use client";

import dynamic from "next/dynamic";
import type { DropPoint } from "@/lib/types";

const DropPointMap = dynamic(() => import("./drop-point-map"), {
  ssr: false,
  loading: () => <div className="h-[260px] animate-pulse rounded-2xl bg-surface-2" />,
});

export function MiniMap({ lat, lng }: { lat: number; lng: number }) {
  const point = { slug: "here", name: "", lat, lng, open_now: true, load_percent: 0 } as DropPoint;
  return <DropPointMap points={[point]} user={null} height={260} />;
}

/** All drop points on one map (home page). */
export function PointsMap({ points, height = 360 }: { points: DropPoint[]; height?: number }) {
  return <DropPointMap points={points} user={null} height={height} />;
}
