import {
  Battery, Cable, Cpu, Factory, Laptop, Lightbulb, Monitor, Package, Plug, Printer, Recycle, Refrigerator,
  Smartphone, Store, Truck, XCircle, type LucideIcon, type LucideProps,
} from "lucide-react";
import type { LotStatus } from "@/lib/types";

const CATEGORY: Record<string, LucideIcon> = {
  "phone-tablet": Smartphone,
  computer: Laptop,
  screen: Monitor,
  battery: Battery,
  "small-appliance": Plug,
  "cable-charger": Cable,
  lamp: Lightbulb,
  "printer-ink": Printer,
  "large-appliance": Refrigerator,
};

/** Line icon for an e-waste category (falls back to a chip icon for new categories). */
export function CategoryIcon({ slug, ...props }: { slug: string } & LucideProps) {
  const Icon = CATEGORY[slug] ?? Cpu;
  return <Icon aria-hidden strokeWidth={1.75} {...props} />;
}

/** Category icon inside a soft rounded tile. */
export function CategoryTile({ slug, size = 44, className = "" }: { slug: string; size?: number; className?: string }) {
  return (
    <span className={`icon-tile ${className}`} style={{ width: size, height: size }}>
      <CategoryIcon slug={slug} size={Math.round(size * 0.5)} />
    </span>
  );
}

export const STATUS_ICON: Record<LotStatus, LucideIcon> = {
  open: Store,
  sealed: Package,
  in_transit: Truck,
  received: Factory,
  completed: Recycle,
  cancelled: XCircle,
};

export function StatusIcon({ status, ...props }: { status: LotStatus } & LucideProps) {
  const Icon = STATUS_ICON[status];
  return <Icon aria-hidden strokeWidth={1.75} {...props} />;
}
