"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { useEffect } from "react";
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from "react-leaflet";

export interface RouteStop {
  lat: number;
  lng: number;
  label: string;
  mark: string;
}

const icon = (mark: string) =>
  L.divIcon({
    className: "",
    iconSize: [32, 32],
    iconAnchor: [16, 16],
    html: `<span style="display:grid;place-items:center;width:32px;height:32px;border-radius:50%;background:#042c53;color:#fff;border:3px solid #fff;font:600 14px system-ui;box-shadow:0 2px 6px #0003">${mark}</span>`,
  });

function Fit({ stops }: { stops: RouteStop[] }) {
  const map = useMap();
  useEffect(() => {
    if (stops.length === 1) map.setView([stops[0].lat, stops[0].lng], 13);
    else map.fitBounds(L.latLngBounds(stops.map((s) => [s.lat, s.lng])), { padding: [40, 40], maxZoom: 13 });
  }, [map, stops]);
  return null;
}

export default function LotRouteMap({ stops }: { stops: RouteStop[] }) {
  return (
    <MapContainer center={[stops[0].lat, stops[0].lng]} zoom={11} style={{ height: 300, width: "100%" }} className="rounded-2xl" scrollWheelZoom={false}>
      <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      <Fit stops={stops} />
      <Polyline positions={stops.map((s) => [s.lat, s.lng])} pathOptions={{ color: "#042c53", weight: 3, dashArray: "6 8" }} />
      {stops.map((s, i) => (
        <Marker key={i} position={[s.lat, s.lng]} icon={icon(s.mark)}>
          <Popup>{s.label}</Popup>
        </Marker>
      ))}
    </MapContainer>
  );
}
