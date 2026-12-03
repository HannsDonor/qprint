import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { printerTokenHash } from "@/lib/printer-monitor";

export const printerPairingLifetimeSeconds = 5 * 60;

type PrinterApproval = { printerName: string; tokenHash: string; expiresAt: number };

function sign(payload: string) {
  const secret = process.env.SESSION_PASSWORD;
  if (!secret || secret.length < 32) throw new Error("Printer approval requires the QPrint session secret.");
  return createHmac("sha256", secret).update("qprint-printer-approval-v1\0").update(payload).digest();
}

export function createPrinterPairing(printerName: string) {
  const token = randomBytes(32).toString("base64url");
  const approval: PrinterApproval = {
    printerName,
    tokenHash: printerTokenHash(token).toString("hex"),
    expiresAt: Date.now() + printerPairingLifetimeSeconds * 1000,
  };
  const payload = Buffer.from(JSON.stringify(approval)).toString("base64url");
  return { ticket: `${payload}.${sign(payload).toString("base64url")}`, token, expiresIn: printerPairingLifetimeSeconds };
}

export function readPrinterApproval(ticket: unknown): PrinterApproval | null {
  if (typeof ticket !== "string" || ticket.length > 1600) return null;
  const match = /^([\w-]+)\.([\w-]{43})$/.exec(ticket);
  if (!match) return null;
  const signature = Buffer.from(match[2], "base64url");
  const expected = sign(match[1]);
  if (!timingSafeEqual(signature, expected)) return null;

  try {
    const data = JSON.parse(Buffer.from(match[1], "base64url").toString("utf8")) as PrinterApproval;
    return typeof data.printerName === "string" && /^[a-f\d]{64}$/.test(data.tokenHash)
      && Number.isSafeInteger(data.expiresAt) && data.expiresAt > Date.now() ? data : null;
  } catch {
    return null;
  }
}
