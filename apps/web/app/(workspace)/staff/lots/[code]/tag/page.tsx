import type { Metadata } from "next";
import { safeDecode } from "@/lib/lots";
import { Suspense } from "react";
import { WasteTag } from "@/components/waste-tag";

export const metadata: Metadata = { title: "พิมพ์ Waste Tag", robots: { index: false } };

async function Loader({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <WasteTag code={safeDecode(code).toUpperCase()} />;
}

export default function TagPage({ params }: PageProps<"/staff/lots/[code]/tag">) {
  return (
    <div className="print:p-0">
      <Suspense fallback={<div className="h-96 animate-pulse rounded-2xl bg-surface-2" />}>
        <Loader params={params} />
      </Suspense>
    </div>
  );
}
