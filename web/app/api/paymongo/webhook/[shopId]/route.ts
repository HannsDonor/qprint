import { paymongoMerchant, validPaymongoSignature } from "@/lib/paymongo";
import { reconcilePaymongoWebhook } from "@/lib/paymongo-orders";

const maxBodyBytes = 256 * 1024;

async function readBody(request: Request) {
  if (!request.body || Number(request.headers.get("content-length")) > maxBodyBytes) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks, total);
      total += value.length;
      if (total > maxBodyBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ shopId: string }> }) {
  const { shopId: rawShopId } = await params;
  const shopId = Number(rawShopId);
  if (!/^\d+$/.test(rawShopId) || !Number.isSafeInteger(shopId) || shopId < 1) return new Response(null, { status: 404 });
  try {
    const merchant = paymongoMerchant(shopId);
    if (!merchant) return new Response(null, { status: 404 });
    const signature = request.headers.get("paymongo-signature");
    if (!signature) return new Response(null, { status: 401 });
    const body = await readBody(request);
    if (!body) return new Response(null, { status: 413 });
    if (!validPaymongoSignature(merchant, signature, body)) return new Response(null, { status: 401 });
    const event = JSON.parse(body.toString("utf8"))?.data?.attributes;
    if (event?.type !== "payment.paid" || event.livemode !== merchant.live) return new Response(null, { status: 200 });
    const intentId = event.data?.attributes?.payment_intent_id;
    if (typeof intentId !== "string" || !/^pi_[\w-]{1,77}$/.test(intentId)) return new Response(null, { status: 400 });
    await reconcilePaymongoWebhook(shopId, intentId, merchant);
    return new Response(null, { status: 200 });
  } catch (error) {
    if (error instanceof SyntaxError) return new Response(null, { status: 400 });
    console.error("Could not reconcile PayMongo webhook", { shopId, error });
    return new Response(null, { status: 503 });
  }
}
