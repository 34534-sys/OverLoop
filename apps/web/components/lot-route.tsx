"use client";

import dynamic from "next/dynamic";
import type { RouteStop } from "./lot-route-map";

const LotRouteMap = dynamic(() => import("./lot-route-map"), {
  ssr: false,
  loading: () => <div className="h-[300px] animate-pulse rounded-2xl bg-surface-2" />,
});

export function LotRoute({ stops }: { stops: RouteStop[] }) {
  return <LotRouteMap stops={stops} />;
}
