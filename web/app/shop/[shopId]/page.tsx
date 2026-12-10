import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { cache, Suspense } from "react";
import ShopStorefront from "@/components/shop-storefront";
import { readPublicStorefront } from "@/lib/shop-storefront-data";
import { storefrontShopId } from "@/lib/shop-storefront";

const storefront = cache(async (shopId: string) => {
  const id = storefrontShopId(shopId);
  return id ? readPublicStorefront(id) : null;
});

export async function generateMetadata({ params }: PageProps<"/shop/[shopId]">): Promise<Metadata> {
  await connection();
  const data = await storefront((await params).shopId);
  if (!data) return { title: "Shop not found · QPrint" };
  const { shop, settings: { tagline, about, hideAbout } } = data;
  return { title: `${shop.name} · QPrint`, description: tagline || (!hideAbout && (about || shop.description)) || `Printing prices and hours for ${shop.name}.` };
}

async function PublicStorefront({ params }: { params: PageProps<"/shop/[shopId]">["params"] }) {
  await connection();
  const data = await storefront((await params).shopId);
  if (!data) notFound();
  return <ShopStorefront {...data} />;
}

export default function ShopPage({ params }: PageProps<"/shop/[shopId]">) {
  return <main className="storefront-public"><Suspense fallback={<p className="m-auto" role="status">Loading print shop…</p>}>
    <PublicStorefront params={params} />
  </Suspense></main>;
}
