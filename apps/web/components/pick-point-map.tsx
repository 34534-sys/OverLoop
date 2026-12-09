"use client";

import "leaflet/dist/leaflet.css";
import { CircleMarker, MapContainer, TileLayer, useMap, useMapEvents } from "react-leaflet";
import { useEffect } from "react";
import { useT } from "@/lib/i18n/client";

function Clicks({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({ click: (e) => onPick(e.latlng.lat, e.latlng.lng) });
  return null;
}

function Follow({ value }: { value: { lat: number; lng: number } | null }) {
  const map = useMap();
  useEffect(() => { if (value) map.setView([value.lat, value.lng], Math.max(map.getZoom(), 15)); }, [map, value]);
  return null;
}

/** Tap to place where you saw it. */
export default function PickPointMap({ value, onPick }: { value: { lat: number; lng: number } | null; onPick: (lat: number, lng: number) => void }) {
  const t = useT();
  return (
    <MapContainer center={value ? [value.lat, value.lng] : [13.75, 100.5]} zoom={value ? 15 : 6} style={{ height: "100%", width: "100%" }} aria-label={t("signals.pickMap")}>
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      <Clicks onPick={onPick} />
      <Follow value={value} />
      {value && <CircleMarker center={[value.lat, value.lng]} radius={10} pathOptions={{ color: "#fff", weight: 3, fillColor: "#c2410c", fillOpacity: 1 }} />}
    </MapContainer>
  );
}
