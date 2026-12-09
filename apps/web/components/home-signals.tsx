import Link from "next/link";
import { Radar } from "lucide-react";
import { getPublicRadar } from "@/lib/server-api";
import { SignalMapLazy } from "./signal-map-lazy";
import { SignalLegend } from "./signal-legend";
import { getI18n } from "@/lib/i18n/server";

/** Home: the last week's public signal cells, or an honest status when there is nothing to show. */
export async function HomeSignals() {
  const [map, { t }] = await Promise.all([getPublicRadar(7), getI18n()]);
  if (map === null) {
    return <div className="card space-y-2 p-6 text-center" role="status">
      <span className="icon-tile mx-auto h-14 w-14"><Radar size={28} aria-hidden /></span>
      <p className="text-lg font-semibold">{t("home.mapDown")}</p>
      <p className="text-base text-muted">{t("home.mapDownText")}</p>
    </div>;
  }
  if (map.cells.length === 0) {
    return <div className="card space-y-2 p-6 text-center" role="status">
      <span className="icon-tile mx-auto h-14 w-14"><Radar size={28} aria-hidden /></span>
      <p className="text-lg font-semibold">{t("home.mapEmpty")}</p>
      <p className="text-base text-muted">{t("home.mapEmptyText")} <Link href="/report" className="font-semibold text-signal underline underline-offset-4">{t("home.mapEmptyLink")}</Link></p>
    </div>;
  }
  return (
    <div className="space-y-3">
      <div className="h-[340px] overflow-hidden rounded-[20px] border border-line"><SignalMapLazy cells={map.cells} height={340} /></div>
      <SignalLegend t={t} />
    </div>
  );
}
