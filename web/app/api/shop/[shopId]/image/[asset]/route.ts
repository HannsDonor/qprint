import { connection } from "next/server";
import { readStorefrontImage } from "@/lib/shop-storefront-data";
import { assets, storefrontShopId } from "@/lib/shop-storefront";

export async function GET(_request: Request, { params }: RouteContext<"/api/shop/[shopId]/image/[asset]">) {
  await connection();
  const { shopId, asset } = await params;
  const id = storefrontShopId(shopId);
  const key = assets.find(name => name === asset);
  if (!id || !key) return new Response(null, { status: 404 });
  const image = await readStorefrontImage(id, key);
  if (!image) return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(new Uint8Array(image), { headers: {
    "Content-Type": "image/webp", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
  } });
}
