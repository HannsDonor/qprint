"use client";

import { useLinkStatus } from "next/link";

export default function HomeUploadStatus() {
  const { pending } = useLinkStatus();
  return <>
    <span>{pending ? "Opening…" : "Select shop"}</span>
    <span className="sr-only" role="status">{pending ? "Opening print order." : ""}</span>
  </>;
}
