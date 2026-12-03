import { NextResponse } from "next/server";
import { canOperateCounter, getOwnerSession } from "@/lib/session";
import { findOwnerShop, getOwnerQueue } from "@/lib/owner-data";

export async function GET() {
  const session = await getOwnerSession();
  if (!canOperateCounter(session)) return NextResponse.json({ error: "Sign in to view the printing queue." }, { status: 401 });
  try {
    const owner = await findOwnerShop(session.userId);
    if (!owner) return NextResponse.json({ error: "No shop is associated with this account." }, { status: 403 });
    return NextResponse.json(await getOwnerQueue(owner.shopId), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Could not load print queue", error);
    return NextResponse.json({ error: "Could not load the print queue." }, { status: 500 });
  }
}
