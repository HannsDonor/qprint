import "server-only";

import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { readShopPrintRates } from "@/lib/print-shops";
import { shopAvailability } from "@/lib/shop-hours";
import { readShopHours, readShopPrioritySettings } from "@/lib/shop-print-settings";
import { photoSlots, storefrontAccent, storefrontShopId, validSlug, type Photo, defaultStorefront, parseStorefrontSettings, storefrontImagePath, type StorefrontAppearance, type StorefrontAsset, type StorefrontSettings, type StorefrontShop } from "@/lib/shop-storefront";

export function storefrontTableMissing(error: unknown) {
  return (error as { code?: string })?.code === "ER_NO_SUCH_TABLE";
}

export async function readStorefrontAppearance(shopId: number): Promise<StorefrontAppearance & { canPublish: boolean }> {
  const defaults = { settings: defaultStorefront, revision: 0, hasLogo: false, hasCover: false, photos: [] };
  try {
    const [[row]] = await db.execute<(RowDataPacket & { settings: unknown; revision: number; has_logo: number; has_cover: number })[]>(
      "SELECT settings, revision, logo_image IS NOT NULL AS has_logo, cover_image IS NOT NULL AS has_cover FROM shop_storefronts WHERE shop_id = ?", [shopId],
    );
    if (!row) return { ...defaults, canPublish: true };
    let saved: unknown = row.settings;
    if (typeof saved === "string") {
      try { saved = JSON.parse(saved); } catch { saved = null; }
    }
    const appearance = { settings: parseStorefrontSettings(saved) ?? defaultStorefront, revision: row.revision,
      hasLogo: Boolean(row.has_logo), hasCover: Boolean(row.has_cover) };
    try {
      const [photos] = await db.execute<(RowDataPacket & { slot: number })[]>(
        "SELECT slot FROM shop_storefront_photos WHERE shop_id = ? ORDER BY slot", [shopId],
      );
      return { ...appearance, photos: photos.map(({ slot }) => photoSlots[slot]).filter(Boolean), canPublish: true };
    } catch (error) {
      if (!storefrontTableMissing(error)) throw error;
      return { ...appearance, photos: [], canPublish: false };
    }
  } catch (error) {
    if (storefrontTableMissing(error)) return { ...defaults, canPublish: false };
    throw error;
  }
}

export async function readStorefrontShop(shopId: number) {
  const [[shop]] = await db.execute<(RowDataPacket & {
    id: number; shop_name: string; address: string; contact_number: string | null; is_active: number;
  })[]>("SELECT id, shop_name, address, contact_number, is_active FROM shops WHERE id = ?", [shopId]);
  if (!shop) return null;
  const [rates, schedules, priorities, appearance] = await Promise.all([
    readShopPrintRates(shopId), readShopHours(db, [shopId]), readShopPrioritySettings(db, [shopId]), readStorefrontAppearance(shopId),
  ]);
  const hours = schedules.get(shopId) ?? null;
  const priority = priorities.get(shopId);
  const info: StorefrontShop = {
    id: shop.id, name: shop.shop_name, address: shop.address, contactNumber: shop.contact_number,
    hours, rates, availability: shopAvailability(Boolean(shop.is_active), hours), priorityFeeCents: priority?.enabled ? priority.feeCents : null,
  };
  return { shop: info, appearance };
}

export async function readPublicStorefront(shopId: number) {
  const data = await readStorefrontShop(shopId);
  if (!data) return null;
  const { shop, appearance } = data;
  const settings = { ...appearance.settings };
  const hidden = settings.hidden;
  if (hidden.includes("notice")) settings.announcement = "";
  if (hidden.includes("about") || settings.hideAbout) settings.about = settings.aboutTitle = "";
  if (hidden.includes("faq")) settings.faq = [];
  if (hidden.includes("benefits")) settings.benefits = [];
  if (hidden.includes("contact")) settings.instagram = settings.facebook = "";
  if (hidden.includes("location")) settings.directions = "";
  if (hidden.includes("gallery")) settings.captions = {};
  return {
    shop, settings,
    photos: hidden.includes("gallery") ? [] : appearance.photos.map(slot => ({ slot, src: storefrontImagePath(shopId, slot, appearance.revision) })),
    logo: appearance.hasLogo ? storefrontImagePath(shop.id, "logo", appearance.revision) : undefined,
    cover: appearance.hasCover ? storefrontImagePath(shop.id, "cover", appearance.revision) : undefined,
  };
}

export async function readStorefrontImage(shopId: number, asset: StorefrontAsset) {
  if (asset !== "logo" && asset !== "cover") {
    const [[row]] = await db.execute<(RowDataPacket & { photo: Buffer })[]>(
      "SELECT photo FROM shop_storefront_photos WHERE shop_id = ? AND slot = ?", [shopId, photoSlots.indexOf(asset)],
    );
    return row?.photo ?? null;
  }
  const column = asset === "logo" ? "logo_image" : "cover_image";
  try {
    const [[row]] = await db.execute<(RowDataPacket & { image: Buffer | null })[]>(
      `SELECT ${column} AS image FROM shop_storefronts WHERE shop_id = ?`, [shopId],
    );
    return row?.image ?? null;
  } catch (error) {
    if (storefrontTableMissing(error)) return null;
    throw error;
  }
}

export async function resolveStorefrontId(key: string) {
  const numeric = storefrontShopId(key);
  if (numeric || !validSlug(key)) return numeric;
  const [[row]] = await db.execute<(RowDataPacket & { shop_id: number })[]>(
    "SELECT shop_id FROM shop_storefront_links WHERE slug = ?", [key],
  );
  return row?.shop_id ?? null;
}

export async function shopBrands(ids: number[]) {
  const brands = new Map<number, { slug: string; logo?: string; accent: string }>();
  if (!ids.length) return brands;
  try {
    const [rows] = await db.query<(RowDataPacket & { shop_id: number; revision: number; has_logo: number; settings: unknown })[]>(
      "SELECT shop_id, revision, logo_image IS NOT NULL AS has_logo, settings FROM shop_storefronts WHERE shop_id IN (?)", [ids],
    );
    for (const row of rows) {
      const settings = parseStorefrontSettings(typeof row.settings === "string" ? JSON.parse(row.settings) : row.settings);
      if (settings) brands.set(row.shop_id, { slug: settings.slug, accent: storefrontAccent(settings),
        logo: row.has_logo ? storefrontImagePath(row.shop_id, "logo", row.revision) : undefined });
    }
  } catch (error) {
    if (!storefrontTableMissing(error)) console.error("Could not load shop branding", error);
  }
  return brands;
}

export async function writeStorefront(shopId: number, revision: number, settings: StorefrontSettings,
  logo: Buffer | null | undefined, cover: Buffer | null | undefined, photos: Partial<Record<Photo, Buffer | null>> = {}) {
  const json = JSON.stringify(settings);
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    if (revision === 0) {
      await connection.execute("INSERT INTO shop_storefronts (shop_id, settings, revision, logo_image, cover_image) VALUES (?, ?, 1, ?, ?)",
        [shopId, json, logo ?? null, cover ?? null]);
    } else {
      const [result] = await connection.execute<ResultSetHeader>(`UPDATE shop_storefronts SET settings = ?, revision = revision + 1,
        logo_image = CASE WHEN ? THEN logo_image ELSE ? END, cover_image = CASE WHEN ? THEN cover_image ELSE ? END
        WHERE shop_id = ? AND revision = ?`, [json, logo === undefined, logo ?? null, cover === undefined, cover ?? null, shopId, revision]);
      if (!result.affectedRows) { await connection.rollback(); return false; }
    }
    if (settings.slug) {
      // Keep every published link tied to its original shop, including printed QR codes.
      await connection.execute("INSERT INTO shop_storefront_links (slug, shop_id) VALUES (?, ?) ON DUPLICATE KEY UPDATE slug = slug", [settings.slug, shopId]);
      const [[link]] = await connection.execute<(RowDataPacket & { shop_id: number })[]>(
        "SELECT shop_id FROM shop_storefront_links WHERE slug = ? FOR UPDATE", [settings.slug]);
      if (link.shop_id !== shopId) { await connection.rollback(); return "taken"; }
    }
    for (const [slot, asset] of photoSlots.entries()) {
      const photo = photos[asset];
      if (photo === undefined) continue;
      if (photo === null) await connection.execute("DELETE FROM shop_storefront_photos WHERE shop_id = ? AND slot = ?", [shopId, slot]);
      else await connection.execute("REPLACE INTO shop_storefront_photos (shop_id, slot, photo) VALUES (?, ?, ?)", [shopId, slot, photo]);
    }
    await connection.commit();
    return true;
  } catch (error) {
    await connection.rollback();
    if ((error as { code?: string }).code === "ER_DUP_ENTRY") return false;
    throw error;
  } finally {
    connection.release();
  }
}
