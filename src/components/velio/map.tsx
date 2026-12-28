"use client";

import { Fragment, useEffect, useMemo } from "react";
import { MapContainer, TileLayer, Marker, Popup, CircleMarker, Circle, useMap } from "react-leaflet";
import L from "leaflet";
import { distanceLabel, hasRealCoords, providerCoords, providerDistanceKm, providerTradeNames, serviceById, type Provider } from "@/lib/velio/data";
import { formatListingFromPrice } from "@/lib/velio/price";
import type { UserLocation } from "@/lib/velio/geo";
import { badgeFor } from "@/lib/velio/category-badge";
import { cn } from "@/lib/cn";
import "leaflet/dist/leaflet.css";

/** 40px circular category pin: vibrant category colour, crisp emoji, white ring, soft elevation. */
const iconCache = new Map<string, L.DivIcon>();
export function categoryPin(serviceId: string | null | undefined, active = false, own = false) {
  const key = `${serviceId ?? "annat"}:${active ? 1 : 0}:${own ? 1 : 0}`;
  const hit = iconCache.get(key);
  if (hit) return hit;
  const badge = badgeFor(serviceId);
  const pin = `<span class="velio-cat-pin${active ? " is-active" : ""}${own ? " is-own" : ""}" style="background:${badge.bg}"><span aria-hidden="true">${badge.emoji}</span></span>`;
  const icon = L.divIcon({
    className: "velio-cat-pin-wrap",
    html: own ? `<span class="velio-own-pin">${pin}<span class="velio-own-tag">Ditt</span></span>` : pin,
    iconSize: own ? [48, 58] : [40, 40],
    iconAnchor: own ? [24, 20] : [20, 20],
  });
  iconCache.set(key, icon);
  return icon;
}

function FitView({
  people,
  userLocation,
}: {
  people: Provider[];
  userLocation: UserLocation | null;
}) {
  const map = useMap();
  useEffect(() => {
    if (userLocation) {
      map.setView([userLocation.lat, userLocation.lng], 14);
      return;
    }
    const points: [number, number][] = people.map((person) => {
      const c = providerCoords(person);
      return [c.lat, c.lng];
    });
    if (!points.length) {
      map.setView([59.33, 18.068], 12);
      return;
    }
    if (points.length === 1) {
      map.setView(points[0], 13);
      return;
    }
    map.fitBounds(L.latLngBounds(points).pad(0.35));
  }, [map, people, userLocation]);
  return null;
}

export function CityMap({
  people,
  locationOn,
  userLocation,
  activeId,
  onSelect,
  fullBleed = false,
}: {
  people: Provider[];
  locationOn: boolean;
  userLocation?: UserLocation | null;
  activeArea: string | null;
  activeId?: string | null;
  onArea: (area: string) => void;
  onProvider: (id: string) => void;
  onClear: () => void;
  onSelect?: (id: string) => void;
  /** Edge-to-edge map without the boxed border/rounding. */
  fullBleed?: boolean;
}) {
  const you = locationOn ? userLocation ?? null : null;

  const center = useMemo(() => {
    if (you) return [you.lat, you.lng] as [number, number];
    if (activeId) {
      const person = people.find((item) => item.id === activeId);
      if (person) {
        const c = providerCoords(person);
        return [c.lat, c.lng] as [number, number];
      }
    }
    return [59.33, 18.068] as [number, number];
  }, [activeId, people, you]);

  return (
    <div className={cn("velio-map relative h-full min-h-[16rem] w-full overflow-hidden bg-[#EEF1F4]", fullBleed ? "rounded-none" : "rounded-[1.5rem] shadow-[0_1px_2px_rgba(17,17,17,0.06)]")}>
      <MapContainer center={center} zoom={you ? 15 : 12} className="h-full w-full" scrollWheelZoom attributionControl zoomControl={!fullBleed}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitView people={people} userLocation={you} />
        {you ? (
          <>
            {you.accuracy && you.accuracy < 800 ? (
              <Circle
                center={[you.lat, you.lng]}
                radius={Math.max(25, you.accuracy)}
                pathOptions={{ color: "#3d8f4a", fillColor: "#3d8f4a", fillOpacity: 0.12, weight: 1 }}
              />
            ) : null}
            <CircleMarker
              center={[you.lat, you.lng]}
              radius={9}
              pathOptions={{ color: "#ffffff", weight: 3, fillColor: "#3d8f4a", fillOpacity: 1 }}
            >
              <Popup>
                <span className="font-semibold">Du är här</span>
                <span className="mt-0.5 block text-[0.8125rem] text-muted">{you.label}</span>
              </Popup>
            </CircleMarker>
          </>
        ) : null}
        {people.map((person) => {
          const c = providerCoords(person);
          const active = person.id === activeId;
          const away = distanceLabel(providerDistanceKm(person, you));
          return (
            <Fragment key={person.id}>
            {hasRealCoords(person) ? (
              <Circle
                center={[c.lat, c.lng]}
                radius={500}
                pathOptions={{ color: badgeFor(person.serviceId).bg, weight: 1.5, dashArray: "4 6", fillColor: badgeFor(person.serviceId).bg, fillOpacity: active ? 0.18 : 0.12 }}
              />
            ) : null}
            <Marker
              key={person.id}
              position={[c.lat, c.lng]}
              icon={categoryPin(person.serviceId, active)}
              zIndexOffset={active ? 1000 : 0}
              eventHandlers={{
                click: () => {
                  onSelect?.(person.id);
                },
              }}
            >
              <Popup>
                <button type="button" className="text-left text-[1rem] font-semibold" onClick={() => onSelect?.(person.id)}>
                  {providerTradeNames(person)[0] ?? serviceById(person.serviceId)?.name ?? "Tjänster"}
                  <span className="mt-0.5 block text-[0.8125rem] font-normal text-muted">{person.name}</span>
                  <span className="mt-0.5 block text-[0.8125rem] font-normal text-muted">
                    {person.area} · {formatListingFromPrice(person.price, person.offers)}{away ? ` · ${away}` : ""}
                  </span>
                  {person.radiusKm ? <span className="mt-0.5 block text-[0.8125rem] font-normal text-muted">Tar jobb inom {person.radiusKm} km</span> : null}
                </button>
              </Popup>
            </Marker>
            </Fragment>
          );
        })}
      </MapContainer>
      {you ? (
        <div className="pointer-events-none absolute top-3 left-3 rounded-full bg-white px-3 py-1.5 text-[0.8125rem] font-semibold text-[#15803D] shadow-[0_4px_12px_rgba(0,0,0,0.12)]">
          <span className="mr-1.5 inline-block size-2 rounded-full bg-ok" />
          {you.label}
        </div>
      ) : null}
      {!people.length && !you ? (
        <div className="pointer-events-none absolute inset-x-4 bottom-4 rounded-2xl bg-white px-3 py-2 text-center text-[0.8125rem] text-[#6B7280] shadow-[0_4px_12px_rgba(0,0,0,0.12)]">
          Dela din plats för att se dig på kartan.
        </div>
      ) : null}
    </div>
  );
}

export type JobPin = { id: string; serviceId?: string; lat: number; lng: number; own?: boolean };

function FitPins({ pins }: { pins: JobPin[] }) {
  const map = useMap();
  useEffect(() => {
    if (!pins.length) {
      map.setView([59.33, 18.068], 12);
      return;
    }
    if (pins.length === 1) {
      map.setView([pins[0].lat, pins[0].lng], 14);
      return;
    }
    map.fitBounds(L.latLngBounds(pins.map((pin) => [pin.lat, pin.lng] as [number, number])).pad(0.3));
  }, [map, pins]);
  return null;
}

/** Neighbourhood job map for VELIO Business: colourful category pins on fuzzed (~500 m) job positions. */
export function JobMap({
  pins,
  activeId,
  onSelect,
  fullBleed = true,
}: {
  pins: JobPin[];
  activeId?: string | null;
  onSelect?: (id: string) => void;
  fullBleed?: boolean;
}) {
  return (
    <div className={cn("velio-map relative h-full min-h-[16rem] w-full overflow-hidden bg-[#EEF1F4]", fullBleed ? "rounded-none" : "rounded-[1.5rem]")}>
      <MapContainer center={[59.33, 18.068]} zoom={12} className="h-full w-full" scrollWheelZoom attributionControl zoomControl={false}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitPins pins={pins} />
        {pins.map((pin) => {
          const active = pin.id === activeId;
          const color = badgeFor(pin.serviceId).bg;
          return (
            <Fragment key={pin.id}>
              <Circle
                center={[pin.lat, pin.lng]}
                radius={500}
                pathOptions={{ color, weight: 1.5, dashArray: "4 6", fillColor: color, fillOpacity: active ? 0.18 : 0.12 }}
              />
              <Marker
                position={[pin.lat, pin.lng]}
                icon={categoryPin(pin.serviceId, active, pin.own)}
                zIndexOffset={pin.own ? 1200 : active ? 1000 : 0}
                eventHandlers={{ click: () => onSelect?.(pin.id) }}
              >
                {pin.own ? (
                  <Popup>
                    <span className="font-semibold">Ditt uppdrag</span>
                  </Popup>
                ) : null}
              </Marker>
            </Fragment>
          );
        })}
      </MapContainer>
    </div>
  );
}
