"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap } from "leaflet";
import "leaflet/dist/leaflet.css";

export type MapPosition = { latitude: number; longitude: number };

export default function HomeRasterMap({ position }: { position: MapPosition | null }) {
  const container = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable">("loading");
  const latitude = position?.latitude;
  const longitude = position?.longitude;

  useEffect(() => {
    const element = container.current;
    if (!element) return;

    let active = true;
    let map: LeafletMap | undefined;
    let displayedTile = false;

    void import("leaflet").then(({ map: createMap, tileLayer, circleMarker }) => {
      if (!active) return;
      map = createMap(element, { scrollWheelZoom: false });
      map.attributionControl.setPrefix(false);

      if (latitude !== undefined && longitude !== undefined) {
        const point: [number, number] = [Math.max(-85, Math.min(85, latitude)), longitude];
        map.setView(point, 14);
        circleMarker(point, { radius: 8, color: "#fff", weight: 2, fillColor: "#1769cd", fillOpacity: 1 })
          .bindTooltip("Your approximate location", { permanent: true, direction: "top", offset: [0, -9] })
          .addTo(map);
      } else {
        map.fitBounds([[4.5, 116.5], [22, 128]]);
      }

      tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
        maxZoom: 19,
        updateWhenIdle: true,
      })
        .on("tileload", () => {
          if (!active || displayedTile) return;
          displayedTile = true;
          setStatus("ready");
        })
        .on("load", () => {
          if (active && !displayedTile) setStatus("unavailable");
        })
        .addTo(map);
    }).catch(() => {
      if (active) setStatus("unavailable");
    });

    return () => {
      active = false;
      map?.remove();
    };
  }, [latitude, longitude]);

  return <>
    <div ref={container} className="home-map-frame" role="region"
      aria-label={position ? "Map showing your approximate location" : "Map of the Philippines"} />
    {status === "loading" && <p className="home-shop-message" role="status">Loading map…</p>}
    {status === "unavailable" && <p className="home-shop-message" role="status">The map couldn’t load. Open a shop address below for directions.</p>}
  </>;
}
