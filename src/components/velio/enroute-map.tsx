"use client";

import { useEffect } from "react";
import { CircleMarker, MapContainer, TileLayer, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";

function Fit({ worker, job }: { worker: [number, number]; job: [number, number] }) {
  const map = useMap();
  useEffect(() => {
    const same = Math.abs(worker[0] - job[0]) < 0.0001 && Math.abs(worker[1] - job[1]) < 0.0001;
    if (same) {
      map.setView(worker, 15);
      return;
    }
    map.fitBounds([worker, job], { padding: [18, 18], maxZoom: 15 });
  }, [map, worker, job]);
  return null;
}

export function EnrouteMap({
  worker,
  job,
}: {
  worker: { lat: number; lng: number };
  job: { lat: number; lng: number };
}) {
  const a: [number, number] = [worker.lat, worker.lng];
  const b: [number, number] = [job.lat, job.lng];
  return (
    <div className="mt-2 h-28 overflow-hidden rounded-xl">
      <MapContainer center={a} zoom={13} zoomControl={false} attributionControl={false} dragging={false} className="h-full w-full">
        <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <Fit worker={a} job={b} />
        <CircleMarker center={b} radius={7} pathOptions={{ color: "#ffffff", fillColor: "#111111", fillOpacity: 1, weight: 3 }} />
        <CircleMarker center={a} radius={7} pathOptions={{ color: "#ffffff", fillColor: "#2563EB", fillOpacity: 1, weight: 3 }} />
      </MapContainer>
    </div>
  );
}
