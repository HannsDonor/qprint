import { Suspense } from "react";
import { getCounterContext } from "@/lib/owner-data";
import CounterDisplay from "./counter-display";

async function Display() {
  const shop = await getCounterContext();
  return <CounterDisplay initialShop={shop.shopName} />;
}

export default function DisplayPage() {
  return <Suspense fallback={<p>Loading counter display…</p>}><Display /></Suspense>;
}
