"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect } from "react";
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from "react-leaflet";
import type { Target } from "@/lib/types";
import { scoreBand, targetHref, targetTitle } from "@/lib/desk";
import { useT } from "@/lib/i18n/client";

const COLOR = { high: "#c2410c", mid: "#d99a1f", low: "#0e4f5c" };

function Fit({ targets }: { targets: Target[] }) {
  const map = useMap();
  useEffect(() => {
    if (targets.length === 1) map.setView([targets[0].lat, targets[0].lng], 13);
    else if (targets.length > 1) map.fitBounds(L.latLngBounds(targets.map((t) => [t.lat, t.lng])), { padding: [30, 30], maxZoom: 13 });
  }, [map, targets]);
  return null;
}

export default function TargetMap({ targets }: { targets: Target[] }) {
  const tr = useT();
  return (
    <MapContainer center={[13.6, 101.2]} zoom={8} style={{ height: "100%", width: "100%" }} aria-label={tr("desk.map")}>
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      <Fit targets={targets} />
      {targets.map((t) => (
        <CircleMarker key={t.key} center={[t.lat, t.lng]} radius={t.facility ? 9 : 11}
          pathOptions={{ color: "#fff", weight: 2, fillColor: COLOR[scoreBand(t.score)], fillOpacity: 0.95 }}>
          <Popup><a href={targetHref(t.key)}>{targetTitle(t, tr)}</a><br />{tr("desk.mapScore", { n: t.score })}</Popup>
        </CircleMarker>
      ))}
    </MapContainer>
  );
}
