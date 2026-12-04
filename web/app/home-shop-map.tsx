"use client";

import { useRef, useState } from "react";
import { ArrowUpRight, LocateFixed, Map, MapPin, X } from "lucide-react";
import HomeRasterMap, { type MapPosition } from "./home-raster-map";
import type { ShopSummary } from "./home-shop-search";

function shopMapLink(shop: ShopSummary, position: MapPosition | null) {
  const address = `${shop.name}, ${shop.address}`;
  if (!position) return `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: address })}`;
  return `https://www.google.com/maps/dir/?${new URLSearchParams({
    api: "1", origin: `${position.latitude},${position.longitude}`, destination: address,
  })}`;
}

export default function HomeShopMap({ shops }: { shops: ShopSummary[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [locationAvailable, setLocationAvailable] = useState(false);
  const [localLocationLink, setLocalLocationLink] = useState(false);
  const [position, setPosition] = useState<MapPosition | null>(null);
  const [locating, setLocating] = useState(false);
  const [notice, setNotice] = useState("");

  function openMap() {
    dialog.current?.showModal();
    setOpen(true);
    setLocationAvailable(window.isSecureContext && Boolean(navigator.geolocation));
    setLocalLocationLink(window.location.hostname === "qprint.test");
  }

  function locate() {
    setLocating(true);
    setNotice("");
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setPosition({
        latitude: Number(coords.latitude.toFixed(3)),
        longitude: Number(coords.longitude.toFixed(3)),
      });
      setLocating(false);
    }, (error) => {
      setNotice(error.code === error.PERMISSION_DENIED
        ? "Location access was denied. You can still open any shop address."
        : "Your location couldn’t be found. Try again or open a shop address.");
      setLocating(false);
    }, { timeout: 10000, maximumAge: 60000 });
  }

  return <>
    <button type="button" className="home-button" aria-haspopup="dialog" onClick={openMap}>
      <Map size={18} aria-hidden="true" /> See map
    </button>
    <dialog ref={dialog} className="home-map-dialog" aria-labelledby="home-map-title" onClose={() => setOpen(false)}>
      <header className="home-map-header">
        <h2 id="home-map-title">Print shop map</h2>
        <form method="dialog">
          <button type="submit" className="home-map-close" aria-label="Close map"><X size={22} aria-hidden="true" /></button>
        </form>
      </header>
      <div className="home-map-body">
        <div className="home-map-actions">
          {locationAvailable && <button type="button" className="home-button" disabled={locating} onClick={locate}>
            <LocateFixed size={18} aria-hidden="true" /> {locating ? "Finding your location…" : position ? "Update my location" : "Use my location"}
          </button>}
          {!locationAvailable && localLocationLink && <a className="home-button" href="http://qprint.localhost/#find-a-shop">
            <LocateFixed size={18} aria-hidden="true" /> Open QPrint with location support
          </a>}
          <a href="https://www.google.com/maps/search/?api=1&query=print+shops+near+me" target="_blank" rel="noopener noreferrer"
            className="home-button">Search nearby in Google Maps <ArrowUpRight size={16} aria-hidden="true" /></a>
        </div>
        {notice && <p className="home-shop-message" role="status">{notice}</p>}
        {open && <HomeRasterMap key={position ? `${position.latitude},${position.longitude}` : "philippines"} position={position} />}
        <h3>QPrint shop addresses</h3>
        {shops.length ? <ul className="home-map-shops">
          {shops.map((shop) => <li key={shop.id}>
            <MapPin size={18} aria-hidden="true" />
            <a href={shopMapLink(shop, position)} target="_blank" rel="noopener noreferrer">
              <span><strong>{shop.name}</strong><span>{shop.address}</span></span>
              <ArrowUpRight size={17} aria-hidden="true" />
            </a>
          </li>)}
        </ul> : <p className="home-shop-message">No shop addresses to show.</p>}
      </div>
    </dialog>
  </>;
}
