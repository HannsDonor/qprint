"use client";

import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { useSavedOrderLinks } from "@/lib/saved-order-link";
import "./recent-orders.css";

export default function HomeResumeOrder() {
  const orders = useSavedOrderLinks();
  if (!orders.length) return null;
  if (orders.length === 1) {
    const [{ path, pending }] = orders;
    return <Link href={path} className="recent-order-button" prefetch={false}>
      <ClipboardList size={17} aria-hidden="true" /> {pending ? "Check your print order" : "Resume your order"}
    </Link>;
  }
  return <details className="recent-orders">
    <summary className="recent-order-button">Recent print orders ({orders.length})</summary>
    <ul role="list">
      {orders.map(({ path, pending }) => {
        const jobCode = new URLSearchParams(path.slice(path.indexOf("#") + 1)).get("jobCode");
        return <li key={path}><Link href={path} prefetch={false}>
          {pending ? "Check submission" : "Track order"} {jobCode}
        </Link></li>;
      })}
    </ul>
  </details>;
}
