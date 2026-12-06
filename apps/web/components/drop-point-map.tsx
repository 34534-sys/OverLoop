"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { MapContainer, Marker, Popup, TileLayer, Circle, useMap } from "react-leaflet";
import { useEffect } from "react";
import type { DropPoint } from "@/lib/types";
import { pinHtml, PIN_SIZE } from "@/lib/pin";

function pin(color: string, name: string, selected: boolean) {
  const size = selected ? PIN_SIZE + 8 : PIN_SIZE;
  return L.divIcon({
    className: "",
    iconSize: [size, size],
    iconAnchor: [size / 2, size],
    popupAnchor: [0, -size],
    html: pinHtml(color, name, selected),
  });
}

const userIcon = L.divIcon({
  className: "",
  iconSize: [18, 18],
  iconAnchor: [9, 9],
  html: `<span style="display:block;width:18px;height:18px;border-radius:50%;background:#185fa5;border:3px solid white;box-shadow:0 0 0 2px #185fa555"></span>`,
});

function FitBounds({ points, user }: { points: DropPoint[]; user: [number, number] | null }) {
  const map = useMap();
  useEffect(() => {
    const coords: [number, number][] = points.map((p) => [p.lat, p.lng]);
    if (user) coords.push(user);
    if (coords.length === 1) map.setView(coords[0], 14);
    else if (coords.length > 1) map.fitBounds(L.latLngBounds(coords), { padding: [40, 40], maxZoom: 14 });
  }, [map, points, user]);
  return null;
}

export default function DropPointMap({
  points,
  user,
  selected,
  onSelect,
  height = 420,
}: {
  points: DropPoint[];
  user: [number, number] | null;
  selected?: string | null;
  onSelect?: (slug: string) => void;
  height?: number | string;
}) {
  return (
    <MapContainer center={[13.7563, 100.5018]} zoom={11} style={{ height, width: "100%" }} className="rounded-2xl" scrollWheelZoom={false}>
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitBounds points={points} user={user} />
      {user && (
        <>
          <Circle center={user} radius={250} pathOptions={{ color: "#185fa5", weight: 1, fillOpacity: 0.08 }} />
          <Marker position={user} icon={userIcon}>
            <Popup>ตำแหน่งของคุณ</Popup>
          </Marker>
        </>
      )}
      {points.map((p) => (
        <Marker
          key={p.slug}
          position={[p.lat, p.lng]}
          title={p.name}
          icon={pin(p.load_percent >= 90 ? "#8a5a00" : p.open_now ? "#1f7a4d" : "#6b7280", p.name, selected === p.slug)}
          eventHandlers={{ click: () => onSelect?.(p.slug) }}
        >
          <Popup>
            <strong>{p.name}</strong>
            <br />
            {p.open_now ? "เปิดอยู่" : "ปิดแล้ว"}
            {p.distance_km !== undefined && ` · ${p.distance_km.toFixed(1)} km`}
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  );
}
