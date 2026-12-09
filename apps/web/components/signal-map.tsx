"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect } from "react";
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from "react-leaflet";
import type { PublicCell } from "@/lib/types";
import { cellKind, cellLines, KIND_COLOR, statusLabel } from "@/lib/signals";
import { useT } from "@/lib/i18n/client";

const THAILAND: [number, number] = [13.4, 101.0];

function Fit({ cells }: { cells: PublicCell[] }) {
  const map = useMap();
  useEffect(() => {
    if (cells.length === 1) map.setView([cells[0].lat, cells[0].lng], 12);
    else if (cells.length > 1) map.fitBounds(L.latLngBounds(cells.map((c) => [c.lat, c.lng])), { padding: [32, 32], maxZoom: 12 });
  }, [map, cells]);
  return null;
}

/** Public signal map: one circle per ~1 km cell, sized by how much evidence it has. */
export default function SignalMap({ cells, height = 420 }: { cells: PublicCell[]; height?: number }) {
  const t = useT();
  return (
    <MapContainer center={THAILAND} zoom={6} scrollWheelZoom={false} style={{ height, width: "100%" }}
      aria-label={t("signals.map")}>
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      <Fit cells={cells} />
      {cells.map((c) => {
        const kind = cellKind(c);
        const weight = c.fire_days + c.reports + c.air + c.satellite;
        return (
          <CircleMarker key={`${c.lat},${c.lng}`} center={[c.lat, c.lng]} radius={Math.min(7 + weight * 2, 18)}
            pathOptions={{ color: "#ffffff", weight: 2, fillColor: KIND_COLOR[kind], fillOpacity: 0.9 }}>
            <Popup>
              <div style={{ fontFamily: "inherit", fontSize: 15, lineHeight: 1.5, minWidth: 200 }}>
                <strong>{t("signals.popupTitle", { province: c.province })}</strong>
                <ul style={{ margin: "6px 0", paddingLeft: 18 }}>{cellLines(c, t).map((l) => <li key={l}>{l}</li>)}</ul>
                <span>{statusLabel(c.status, t)}</span>
              </div>
            </Popup>
          </CircleMarker>
        );
      })}
    </MapContainer>
  );
}
