import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

type Merchant = { secretKey: string; publicKey: string; webhookSecret: string; live: boolean };
type Resource<T> = { id: string; attributes: T };
type IntentAttributes = {
  amount: number;
  currency: string;
  livemode: boolean;
  status: string;
  client_key: string;
  next_action?: { code?: { image_url?: string } };
  payments?: Resource<{ amount: number; currency: string; status: string }>[];
};
export type PaymongoIntent = Resource<IntentAttributes>;
const api = "https://api.paymongo.com/v1";
export const paymongoQrSeconds = 300;

export function paymongoMerchant(shopId: number): Merchant | null {
  const config = process.env.PAYMONGO_SHOPS;
  if (!config) return null;
  const { secretKey, publicKey, webhookSecret } = (JSON.parse(config) as Record<string, Partial<Merchant> | undefined>)[shopId] ?? {};
  if (!secretKey && !publicKey && !webhookSecret) return null;
  const mode = /^sk_(test|live)_/.exec(secretKey ?? "")?.[1];
  if (!mode || !secretKey || !publicKey?.startsWith(`pk_${mode}_`) || !webhookSecret) {
    throw new Error(`Invalid PayMongo configuration for shop ${shopId}.`);
  }
  return { secretKey, publicKey, webhookSecret, live: mode === "live" };
}

async function paymongoRequest<T>(path: string, key: string, attributes?: object) {
  const response = await fetch(`${api}/${path}`, {
    method: attributes ? "POST" : "GET",
    headers: {
      Authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}`,
      "Content-Type": "application/json",
    },
    body: attributes ? JSON.stringify({ data: { attributes } }) : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(6_000),
  });
  if (!response.ok) throw new Error(`PayMongo ${path.split("/")[0]} returned HTTP ${response.status}.`);
  const { data } = await response.json() as { data?: Resource<T> };
  if (!data?.id || !data.attributes) throw new Error("PayMongo returned an invalid response.");
  return data;
}

export function createPaymongoIntent(merchant: Merchant, amount: number, jobCode: string) {
  return paymongoRequest<IntentAttributes>("payment_intents", merchant.secretKey, {
    amount, currency: "PHP", payment_method_allowed: ["qrph"], description: `QPrint order ${jobCode}`,
  });
}

export function retrievePaymongoIntent(merchant: Merchant, intentId: string) {
  return paymongoRequest<IntentAttributes>(`payment_intents/${encodeURIComponent(intentId)}`, merchant.secretKey);
}

export async function attachPaymongoQr(merchant: Merchant, intent: PaymongoIntent) {
  const method = await paymongoRequest<object>("payment_methods", merchant.publicKey, {
    type: "qrph", expiry_seconds: paymongoQrSeconds,
  });
  return paymongoRequest<IntentAttributes>(`payment_intents/${encodeURIComponent(intent.id)}/attach`, merchant.publicKey, {
    payment_method: method.id, client_key: intent.attributes.client_key,
  });
}

export function paymongoQrImage(intent: PaymongoIntent) {
  const image = intent.attributes.next_action?.code?.image_url;
  return typeof image === "string" && image.length <= 262_144 && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(image)
    ? image : null;
}

export function validPaymongoSignature(merchant: Merchant, signature: string, body: Buffer, now = Date.now()) {
  const parts = new Map(signature.split(",").map((part) => part.trim().split("=", 2) as [string, string]));
  const timestamp = parts.get("t") ?? "";
  const digest = parts.get(merchant.live ? "li" : "te") ?? "";
  if (!/^\d{10}$/.test(timestamp) || !/^[a-f\d]{64}$/i.test(digest) || Math.abs(now - Number(timestamp) * 1000) > 5 * 60_000) return false;
  const expected = createHmac("sha256", merchant.webhookSecret).update(`${timestamp}.`).update(body).digest();
  return timingSafeEqual(expected, Buffer.from(digest, "hex"));
}
