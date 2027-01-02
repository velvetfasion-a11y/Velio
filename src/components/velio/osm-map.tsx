"use client";

import dynamic from "next/dynamic";
import type { ComponentProps } from "react";

/** Leaflet needs the browser — load OpenStreetMap map only on the client. */
export const CityMap = dynamic(
  () => import("@/components/velio/map").then((mod) => mod.CityMap),
  {
    ssr: false,
    loading: () => (
      <div className="grid h-full min-h-[16rem] place-items-center rounded-[1.5rem] bg-[#EEF1F4] text-[1rem] text-[#6B7280]">
        Laddar karta…
      </div>
    ),
  },
);

export const JobMap = dynamic(
  () => import("@/components/velio/map").then((mod) => mod.JobMap),
  {
    ssr: false,
    loading: () => (
      <div className="grid h-full min-h-[16rem] place-items-center bg-[#EEF1F4] text-[1rem] text-[#6B7280]">
        Laddar karta…
      </div>
    ),
  },
);

export type CityMapProps = ComponentProps<typeof CityMap>;
