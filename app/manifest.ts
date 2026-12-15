import type { MetadataRoute } from "next";

export const dynamic = "force-static";

export default function manifest(): MetadataRoute.Manifest {
  const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
  return {
    name: "VELIO",
    short_name: "VELIO",
    description: "VELIO — boka elektriker, städning och andra tjänster nära dig.",
    start_url: `${basePath}/app/`,
    scope: `${basePath}/`,
    display: "standalone",
    background_color: "#FAF8F5",
    theme_color: "#FAF8F5",
    lang: "sv",
    icons: [
      { src: `${basePath}/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `${basePath}/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      // Full-bleed artwork with the V inside the 80 % safe zone, so the same files work as maskable icons.
      { src: `${basePath}/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "maskable" },
      { src: `${basePath}/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: `${basePath}/favicon.svg`, sizes: "any", type: "image/svg+xml" },
    ],
  };
}
