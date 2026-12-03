import { connection, NextResponse } from "next/server";
import { listPrintShops } from "@/lib/print-shops";

export async function GET(request: Request) {
  await connection();
  try {
    return NextResponse.json({ shops: await listPrintShops(new URL(request.url).searchParams.get("view") === "print-order") }, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    console.error("Could not load QPrint shops", error);
    return NextResponse.json({ error: "Could not load print shops. Check the MySQL connection." }, { status: 503 });
  }
}
