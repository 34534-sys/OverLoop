import type { Metadata } from "next";
import { Suspense } from "react";
import { ItemLabels } from "@/components/item-labels";

export const metadata: Metadata = { title: "พิมพ์ป้ายรหัสสินค้า", robots: { index: false } };

async function Loader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ItemLabels intakeId={id} />;
}

export default function LabelsPage({ params }: PageProps<"/staff/intakes/[id]/labels">) {
  return (
    <div className="print:p-0">
      <Suspense fallback={<div className="h-64 animate-pulse rounded-[20px] bg-surface-2" />}>
        <Loader params={params} />
      </Suspense>
    </div>
  );
}
