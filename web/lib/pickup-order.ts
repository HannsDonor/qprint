import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Pool, RowDataPacket } from "mysql2/promise";
import { trackingLifetimeMs } from "@/lib/order-retention";
import type { PaymentQuote } from "@/lib/queue-payment";

export type ManualQrPayment = { shopId: number; totalCents: number; quote: PaymentQuote | null };

type PickupOrder = RowDataPacket & {
  id: number;
  job_code: string;
  qr_token_hash: string;
  status: string;
  print_type: "standard" | "priority";
  priority_fee: string;
  shop_id: number | null;
  total_price: string;
  expires_at: Date | null;
  paid_at: Date | null;
  created_at: Date;
  manual_qr_payment?: ManualQrPayment | null;
};

export function readPickupDetails(input: unknown) {
  if (!input || typeof input !== "object") return null;
  const { jobCode, qrToken } = input as Record<string, unknown>;
  if (typeof jobCode !== "string" || !jobCode.trim() || typeof qrToken !== "string" || !qrToken) return null;
  return { jobCode: jobCode.trim(), qrToken };
}

export function matchesToken(token: string, hash: string) {
  if (!/^[a-f\d]{64}$/i.test(hash)) return false;
  return timingSafeEqual(createHash("sha256").update(token).digest(), Buffer.from(hash, "hex"));
}

export function readTrackingLink(input: unknown) {
  const pickup = readPickupDetails(input);
  return pickup && /^QP-[a-f\d]{10}$/i.test(pickup.jobCode) && /^[\w-]{43}$/.test(pickup.qrToken) ? pickup : null;
}

export function trackingExpiry(order: Pick<PickupOrder, "paid_at" | "created_at">) {
  return new Date((order.paid_at ?? order.created_at).getTime() + trackingLifetimeMs);
}

export function newPickupDetails(reference?: { jobCode: string; qrToken: string }) {
  const jobCode = reference?.jobCode.toUpperCase() ?? `QP-${randomBytes(5).toString("hex").toUpperCase()}`;
  const qrToken = reference?.qrToken ?? randomBytes(32).toString("base64url");
  return { jobCode, qrToken, qrTokenHash: createHash("sha256").update(qrToken).digest("hex") };
}

export function paymentConfirmationError(order: PickupOrder) {
  if (order.status !== "awaiting_payment") return "This print order has already been paid or cannot be confirmed.";
  if (order.expires_at && new Date(order.expires_at).getTime() <= Date.now()) return "This print order has expired.";
  return null;
}

export async function findOrderByPickup(
  connection: Pick<Pool, "query">,
  pickup: NonNullable<ReturnType<typeof readPickupDetails>>,
  lock = false,
) {
  const [orders] = await connection.query<PickupOrder[]>(`SELECT *
    FROM print_jobs WHERE job_code = ? LIMIT 1${lock ? " FOR UPDATE" : ""}`, [pickup.jobCode]);
  const order = orders[0];
  return order && matchesToken(pickup.qrToken, order.qr_token_hash) ? order : null;
}

export async function findPickupOrder(
  connection: Pick<Pool, "query">,
  shopId: number,
  pickup: NonNullable<ReturnType<typeof readPickupDetails>>,
  lock = false,
) {
  const order = await findOrderByPickup(connection, pickup, lock);
  if (!order) return { error: "That QR code is not valid for this shop." };
  if (order.shop_id !== null && order.shop_id !== shopId) return { error: "This print order belongs to another shop." };
  return { order };
}
