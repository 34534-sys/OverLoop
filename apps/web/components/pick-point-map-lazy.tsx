"use client";

import dynamic from "next/dynamic";

const PickPointMap = dynamic(() => import("./pick-point-map"), { ssr: false, loading: () => <div className="h-full animate-pulse bg-surface-2" /> });

export function PickPointMapLazy(props: { value: { lat: number; lng: number } | null; onPick: (lat: number, lng: number) => void }) {
  return <PickPointMap {...props} />;
}
