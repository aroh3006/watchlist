import type { MetadataRoute } from "next";

// Colours match the light theme (the default): --color-bg is 243 237 224.
const LIGHT_BG = "#f3ede0";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Watchlist",
    short_name: "Watchlist",
    description: "Track what you watch. Discover what's next.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: LIGHT_BG,
    theme_color: LIGHT_BG,
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
