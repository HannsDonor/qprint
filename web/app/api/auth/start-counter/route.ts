import { NextResponse } from "next/server";
import { findOwnerShop } from "@/lib/owner-data";
import { isSameOrigin } from "@/lib/same-origin";
import { getOwnerSession } from "@/lib/session";

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "Open counter mode from QPrint." }, { status: 403 });
  const session = await getOwnerSession();
  if (!session.userId || session.role !== "shop_owner") {
    return NextResponse.json({ error: "Sign in as the shop owner to start counter mode." }, { status: 403 });
  }

  try {
    if (!await findOwnerShop(session.userId)) {
      return NextResponse.json({ error: "No shop is associated with this account." }, { status: 403 });
    }
    session.role = "shop_counter";
    await session.save();
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Could not start QPrint counter mode", error);
    return NextResponse.json({ error: "Could not start counter mode. Try again." }, { status: 500 });
  }
}
