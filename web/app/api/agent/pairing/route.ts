import { NextResponse } from "next/server";
import type { RowDataPacket } from "mysql2";
import type { PoolConnection } from "mysql2/promise";
import { busyDispatchStates, effectivePrintState, printTransaction, type DispatchRow } from "@/lib/print-dispatch";
import type { PrinterView } from "@/lib/print-queue";
import { createPrinterPairing } from "@/lib/printer-pairing";
import { printerReportLifetimeMs, printerTokenHash } from "@/lib/printer-monitor";

const headers = { "Cache-Control": "no-store" };
type PrinterMonitorRow = RowDataPacket & { token_hash: Buffer; snapshot: PrinterView | null; last_seen_ms: number | null };

export async function POST(request: Request) {
  try {
    const authorization = request.headers.get("authorization");
    if (authorization !== null) {
      const token = /^Bearer ([\w-]{43})$/.exec(authorization)?.[1];
      if (!token) return NextResponse.json({ error: "Invalid printer pairing." }, { status: 401, headers });
      return await redeem(printerTokenHash(token));
    }
    const body = await request.json().catch(() => null);
    const name = typeof body?.printerName === "string" ? body.printerName.trim() : "";
    if (!name || name.length > 150) {
      return NextResponse.json({ error: "Enter a Windows printer name." }, { status: 400, headers });
    }
    return NextResponse.json(createPrinterPairing(name), { headers });
  } catch (error) {
    console.error("Could not complete printer browser pairing", error);
    return NextResponse.json({ error: "Printer pairing is temporarily unavailable." }, { status: 503, headers });
  }
}

async function redeem(hash: Buffer) {
  return printTransaction(async (connection) => {
    const [[pairing]] = await connection.query<(RowDataPacket & {
      shop_id: number; previous_token_hash: Buffer | null; expires_at_ms: number; redeemed_at_ms: number | null;
    })[]>(`SELECT shop_id, previous_token_hash, expires_at_ms, redeemed_at_ms
      FROM shop_printer_pairings WHERE token_hash = ? FOR UPDATE`, [hash]);
    if (!pairing) return new Response(null, { status: 202, headers });
    if (pairing.expires_at_ms <= Date.now()) return new Response(null, { status: 410, headers });

    await connection.query("SELECT id FROM shops WHERE id = ? FOR UPDATE", [pairing.shop_id]);
    const [[current]] = await connection.query<PrinterMonitorRow[]>(`SELECT token_hash, snapshot, last_seen_ms
      FROM shop_printer_monitors WHERE shop_id = ? FOR UPDATE`, [pairing.shop_id]);
    const currentHash = current?.token_hash ?? null;
    if (pairing.redeemed_at_ms !== null) {
      return new Response(null, { status: currentHash?.equals(hash) ? 204 : 409, headers });
    }

    const previous = pairing.previous_token_hash;
    const unchanged = previous === null ? currentHash === null : currentHash?.equals(previous);
    if (!unchanged) return new Response(null, { status: 409, headers });
    if (current && await hasPendingPrint(connection, pairing.shop_id, current)) {
      return new Response(null, { status: 423, headers });
    }

    await connection.execute(`INSERT INTO shop_printer_monitors (shop_id, token_hash) VALUES (?, ?)
      ON DUPLICATE KEY UPDATE token_hash = ?, snapshot = NULL, last_seen_ms = NULL`, [pairing.shop_id, hash, hash]);
    try {
      await connection.execute("UPDATE shop_printer_monitors SET selected_printer_name = NULL WHERE shop_id = ?", [pairing.shop_id]);
    } catch (failure) {
      if ((failure as { code?: string }).code !== "ER_BAD_FIELD_ERROR") throw failure;
    }
    await connection.execute("UPDATE shop_printer_pairings SET redeemed_at_ms = ? WHERE token_hash = ?", [Date.now(), hash]);
    return new Response(null, { status: 204, headers });
  });
}

async function hasPendingPrint(connection: PoolConnection, shopId: number, current: PrinterMonitorRow) {
  if (current.last_seen_ms !== null && Date.now() - current.last_seen_ms <= printerReportLifetimeMs && current.snapshot?.jobs.length) return true;
  try {
    const [dispatches] = await connection.query<DispatchRow[]>(`SELECT job_id, attempt_id, state, updated_ms, error
      FROM shop_print_dispatches WHERE shop_id = ? AND state IN ('requested', 'preparing', 'sending')`, [shopId]);
    return dispatches.some((row) => busyDispatchStates.includes(effectivePrintState(row)));
  } catch (error) {
    if ((error as { code?: string }).code !== "ER_NO_SUCH_TABLE") throw error;
    return false;
  }
}
