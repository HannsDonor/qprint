"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function OrderDayRefresh({ today }: { today: string }) {
  const router = useRouter();
  useEffect(() => {
    const midnight = Date.parse(today + "T00:00:00+08:00") + 86_400_000;
    function refresh() {
      if (Date.now() >= midnight && !document.hidden) router.refresh();
    }
    const timer = window.setTimeout(refresh, Math.max(0, midnight - Date.now() + 100));
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router, today]);
  return null;
}
