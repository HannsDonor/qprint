import "server-only";
import { createCipheriv, createECDH, createHmac, createPrivateKey, ECDH, hkdfSync, randomBytes, sign } from "node:crypto";

export type PickupSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };

const supportedPushHost = /^(?:fcm\.googleapis\.com|(?:[a-z\d-]+\.)*push\.services\.mozilla\.com|(?:[a-z\d-]+\.)+notify\.windows\.com|(?:[a-z\d-]+\.)*push\.apple\.com)$/i;

export function readPushEndpoint(input: unknown) {
  if (typeof input !== "string" || input.length > 2048) return null;
  try {
    const url = new URL(input);
    return url.protocol === "https:" && !url.port && !url.username && !url.password && !url.hash
      && supportedPushHost.test(url.hostname) && url.pathname !== "/" ? url : null;
  } catch { return null; }
}

export function readPickupSubscription(input: unknown): PickupSubscription | null {
  if (!input || typeof input !== "object") return null;
  const { endpoint, keys } = input as Partial<PickupSubscription>;
  if (typeof endpoint !== "string" || !readPushEndpoint(endpoint) || typeof keys?.p256dh !== "string" || typeof keys.auth !== "string"
    || !/^[\w-]{87}$/.test(keys.p256dh) || !/^[\w-]{22}$/.test(keys.auth)) return null;
  try {
    const point = Buffer.from(keys.p256dh, "base64url");
    if (point[0] !== 4) return null;
    ECDH.convertKey(point, "prime256v1");
    return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
  } catch { return null; }
}

let cachedIdentity: { key: ReturnType<typeof createPrivateKey>; publicKey: string } | undefined;

function pushIdentity() {
  if (cachedIdentity) return cachedIdentity;
  const secret = process.env.SESSION_PASSWORD;
  if (!secret || secret.length < 32) return null;
  // Derive a stable, separate signing key so a restart does not invalidate subscriptions.
  const pair = createECDH("prime256v1");
  for (let attempt = 0; attempt < 8; attempt++) {
    const seed = createHmac("sha256", secret).update(`qprint pickup push signing key ${attempt}`).digest();
    try { pair.setPrivateKey(seed); } catch { continue; }
    const point = pair.getPublicKey();
    const key = createPrivateKey({ format: "jwk", key: {
      kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"),
      y: point.subarray(33).toString("base64url"), d: seed.toString("base64url"),
    } });
    cachedIdentity = { key, publicKey: point.toString("base64url") };
    return cachedIdentity;
  }
  throw new Error("Could not initialize the pickup alert signing key.");
}

export function pickupPushPublicKey() {
  return pushIdentity()?.publicKey ?? null;
}

function encodePickupMessage(subscription: PickupSubscription, jobCode: string) {
  // RFC 8291 and RFC 8188. Pickup messages fit in one AES-GCM record.
  const device = Buffer.from(subscription.keys.p256dh, "base64url");
  const auth = Buffer.from(subscription.keys.auth, "base64url");
  const pair = createECDH("prime256v1");
  const sender = pair.generateKeys();
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), device, sender]);
  const ikm = Buffer.from(hkdfSync("sha256", pair.computeSecret(device), auth, info, 32));
  const salt = randomBytes(16);
  const key = Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: aes128gcm\0", 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, "Content-Encoding: nonce\0", 12));
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  const size = Buffer.alloc(5);
  size.writeUInt32BE(4096);
  size[4] = sender.length;
  return Buffer.concat([salt, size, sender, cipher.update(JSON.stringify({ jobCode })), cipher.update(Buffer.from([2])),
    cipher.final(), cipher.getAuthTag()]);
}

function jwtPart(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export async function sendPickupPush(subscription: PickupSubscription, jobCode: string, ttl: number) {
  const identity = pushIdentity();
  const endpoint = readPushEndpoint(subscription.endpoint);
  if (!identity || !endpoint) return 400;
  const contact = process.env.PICKUP_PUSH_CONTACT?.trim();
  const claims = { aud: endpoint.origin, exp: Math.floor(Date.now() / 1_000) + 3_600,
    ...(contact && /^(mailto:|https:\/\/)/i.test(contact) ? { sub: contact } : {}) };
  const unsigned = `${jwtPart({ typ: "JWT", alg: "ES256" })}.${jwtPart(claims)}`;
  const signature = sign("sha256", Buffer.from(unsigned), { key: identity.key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  const response = await fetch(endpoint, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(5_000),
    headers: {
      Authorization: `vapid t=${unsigned}.${signature}, k=${identity.publicKey}`,
      TTL: String(ttl), Topic: jobCode, "Content-Type": "application/octet-stream", "Content-Encoding": "aes128gcm",
    },
    body: new Uint8Array(encodePickupMessage(subscription, jobCode)),
  });
  await response.body?.cancel();
  return response.status;
}
