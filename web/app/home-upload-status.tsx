"use client";

import { ArrowRight, LoaderCircle } from "lucide-react";
import { useLinkStatus } from "next/link";

export default function HomeUploadStatus() {
  const { pending } = useLinkStatus();
  return <>
    {pending ? <LoaderCircle size={19} aria-hidden="true" className="motion-safe:animate-spin" /> : <ArrowRight size={19} aria-hidden="true" />}
    <span className="sr-only" role="status">{pending ? "Opening print order." : ""}</span>
  </>;
}
