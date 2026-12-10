import { connection, NextResponse } from "next/server";
import { readPublicStorefront } from "@/lib/shop-storefront-data";
import { storefrontShopId } from "@/lib/shop-storefront";

export async function GET(_request: Request, { params }: RouteContext<"/api/shop/[shopId]">) {
  await connection();
  const id = storefrontShopId((await params).shopId);
  const options = { headers: { "Cache-Control": "no-store" } };
  try {
    const data = id ? await readPublicStorefront(id) : null;
    if (!data) return NextResponse.json({ error: "This print shop could not be found." }, { ...options, status: 404 });
    return NextResponse.json(data, options);
  } catch (error) {
    console.error("Could not load public QPrint storefront", error);
    return NextResponse.json({ error: "Could not load this print shop." }, { ...options, status: 503 });
  }
}
