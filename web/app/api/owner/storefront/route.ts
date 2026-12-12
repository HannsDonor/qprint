import { NextResponse } from "next/server";
import sharp from "sharp";
import { findOwnerShop } from "@/lib/owner-data";
import { isSameOrigin } from "@/lib/same-origin";
import { getOwnerSession } from "@/lib/session";
import { photoSlots, type Photo, parseStorefrontSettings, storefrontLimits, type StorefrontAsset } from "@/lib/shop-storefront";
import { readStorefrontAppearance, storefrontTableMissing, writeStorefront } from "@/lib/shop-storefront-data";

const requestLimit = (2 + photoSlots.length) * storefrontLimits.imageBytes + 65_536;

class UploadError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

async function boundedForm(request: Request) {
  const contentType = request.headers.get("content-type");
  if (!request.body || !contentType?.startsWith("multipart/form-data;")) throw new UploadError("Choose the storefront settings to publish.");
  const tooLarge = () => new UploadError("Choose images up to 3 MB each.", 413);
  if (Number(request.headers.get("content-length")) > requestLimit) throw tooLarge();
  const reader = request.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > requestLimit) {
        await reader.cancel().catch(() => undefined);
        throw tooLarge();
      }
      parts.push(new Uint8Array(result.value));
    }
  } finally {
    reader.releaseLock();
  }
  return new Response(new Blob(parts), { headers: { "Content-Type": contentType } }).formData().catch(() => {
    throw new UploadError("Could not read the storefront settings.");
  });
}

async function imageChange(form: FormData, asset: StorefrontAsset) {
  const action = form.get(`${asset}Action`);
  if (action === "keep") return undefined;
  if (action === "remove") return null;
  if (action !== "upload") throw new UploadError("Choose a valid image action.");
  const file = form.get(asset);
  const label = asset === "logo" ? "logo" : asset === "cover" ? "cover photo" : "gallery photo";
  const failure = () => new UploadError(`Choose a valid PNG, JPG, or WebP ${label} up to 3 MB.`);
  if (!(file instanceof File) || !file.size || file.size > storefrontLimits.imageBytes) throw failure();
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Reject other formats before decoding and re-encode public images without their metadata.
    const png = Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    const webp = Buffer.from(bytes.subarray(0, 4)).toString() === "RIFF" && Buffer.from(bytes.subarray(8, 12)).toString() === "WEBP";
    if (!png && !jpeg && !webp) throw failure();
    const image = sharp(bytes, { limitInputPixels: 25_000_000, failOn: "warning" });
    const { format, pages } = await image.metadata();
    if (!format || !["png", "jpeg", "webp"].includes(format) || (pages ?? 1) > 1) throw failure();
    const width = asset === "logo" ? 400 : asset === "cover" ? 1600 : 1200;
    return await image.autoOrient().resize({ width, height: asset === "logo" ? 400 : 1200, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 84 }).toBuffer();
  } catch {
    throw failure();
  }
}

export async function PUT(request: Request) {
  const session = await getOwnerSession();
  if (!isSameOrigin(request) || session.role !== "shop_owner" || !session.userId) {
    return NextResponse.json({ error: "Only the shop owner can publish this storefront." }, { status: 403 });
  }
  const conflict = () => NextResponse.json({ error: "This storefront was updated in another tab. Reload to see the latest design." }, { status: 409 });
  const unavailable = () => NextResponse.json({ error: "Apply the QPrint database update before publishing your storefront." }, { status: 503 });
  try {
    const owner = await findOwnerShop(session.userId);
    if (!owner) return NextResponse.json({ error: "No shop is associated with this account." }, { status: 404 });
    const form = await boundedForm(request);
    const raw = form.get("settings");
    const rawRevision = form.get("revision");
    const revision = typeof rawRevision === "string" && /^(?:0|[1-9]\d{0,9})$/.test(rawRevision) ? Number(rawRevision) : -1;
    let settings = null;
    try { settings = typeof raw === "string" ? parseStorefrontSettings(JSON.parse(raw)) : null; } catch { /* Invalid settings. */ }
    if (!settings || revision < 0 || revision >= 0xffffffff) throw new UploadError("Check the color, layout, and text before publishing.");
    const current = await readStorefrontAppearance(owner.shopId);
    if (!current.canPublish) return unavailable();
    if (current.revision !== revision) return conflict();
    const [logo, cover] = await Promise.all([imageChange(form, "logo"), imageChange(form, "cover")]);
    const changes: Partial<Record<Photo, Buffer | null>> = {};
    for (const asset of photoSlots) {
      if (!form.has(`${asset}Action`)) continue;
      changes[asset] = await imageChange(form, asset);
      if (changes[asset] === null) delete settings.captions[asset];
    }
    const saved = await writeStorefront(owner.shopId, revision, settings, logo, cover, changes);
    if (saved === "taken") throw new UploadError("That shop link is already taken. Choose another link in Share.", 409);
    if (!saved) return conflict();
    const photos = photoSlots.filter(asset => changes[asset] === undefined ? current.photos.includes(asset) : changes[asset] !== null);
    return NextResponse.json({ settings, photos, revision: revision + 1,
      hasLogo: logo === undefined ? current.hasLogo : logo !== null, hasCover: cover === undefined ? current.hasCover : cover !== null });
  } catch (error) {
    if (error instanceof UploadError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (storefrontTableMissing(error)) return unavailable();
    console.error("Could not publish storefront", error);
    return NextResponse.json({ error: "Could not publish the storefront. Your edits are still here." }, { status: 500 });
  }
}
