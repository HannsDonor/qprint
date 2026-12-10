import "server-only";

import type { ResultSetHeader, RowDataPacket } from "mysql2";
import { db } from "@/lib/db";
import { readShopPrintRates } from "@/lib/print-shops";
import { shopAvailability } from "@/lib/shop-hours";
import { readShopHours, readShopPrioritySettings } from "@/lib/shop-print-settings";
import { defaultStorefront, parseStorefrontSettings, storefrontImagePath, type StorefrontAppearance, type StorefrontAsset, type StorefrontSettings, type StorefrontShop } from "@/lib/shop-storefront";

export function storefrontTableMissing(error: unknown) {
  return (error as { code?: string })?.code === "ER_NO_SUCH_TABLE";
}

export async function readStorefrontAppearance(shopId: number): Promise<StorefrontAppearance & { canPublish: boolean }> {
  const defaults = { settings: defaultStorefront, revision: 0, hasLogo: false, hasCover: false };
  try {
    const [[row]] = await db.execute<(RowDataPacket & { settings: unknown; revision: number; has_logo: number; has_cover: number })[]>(
      "SELECT settings, revision, logo_image IS NOT NULL AS has_logo, cover_image IS NOT NULL AS has_cover FROM shop_storefronts WHERE shop_id = ?", [shopId],
    );
    if (!row) return { ...defaults, canPublish: true };
    let saved: unknown = row.settings;
    if (typeof saved === "string") {
      try { saved = JSON.parse(saved); } catch { saved = null; }
    }
    return { settings: parseStorefrontSettings(saved) ?? defaultStorefront, revision: row.revision,
      hasLogo: Boolean(row.has_logo), hasCover: Boolean(row.has_cover), canPublish: true };
  } catch (error) {
    if (storefrontTableMissing(error)) return { ...defaults, canPublish: false };
    throw error;
  }
}

export async function readStorefrontShop(shopId: number) {
  const [[shop]] = await db.execute<(RowDataPacket & {
    id: number; shop_name: string; description: string | null; address: string; contact_number: string | null; is_active: number;
  })[]>("SELECT id, shop_name, description, address, contact_number, is_active FROM shops WHERE id = ?", [shopId]);
  if (!shop) return null;
  const [rates, schedules, priorities, appearance] = await Promise.all([
    readShopPrintRates(shopId), readShopHours(db, [shopId]), readShopPrioritySettings(db, [shopId]), readStorefrontAppearance(shopId),
  ]);
  const hours = schedules.get(shopId) ?? null;
  const priority = priorities.get(shopId);
  const info: StorefrontShop = {
    id: shop.id, name: shop.shop_name, description: shop.description, address: shop.address, contactNumber: shop.contact_number,
    hours, rates, availability: shopAvailability(Boolean(shop.is_active), hours), priorityFeeCents: priority?.enabled ? priority.feeCents : null,
  };
  return { shop: info, appearance };
}

export async function readPublicStorefront(shopId: number) {
  const data = await readStorefrontShop(shopId);
  if (!data) return null;
  const { shop, appearance } = data;
  return {
    shop,
    settings: appearance.settings,
    logo: appearance.hasLogo ? storefrontImagePath(shop.id, "logo", appearance.revision) : undefined,
    cover: appearance.hasCover ? storefrontImagePath(shop.id, "cover", appearance.revision) : undefined,
  };
}

export async function readStorefrontImage(shopId: number, asset: StorefrontAsset) {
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

export async function writeStorefront(shopId: number, revision: number, settings: StorefrontSettings, logo: Buffer | null | undefined, cover: Buffer | null | undefined) {
  const json = JSON.stringify(settings);
  if (revision === 0) {
    try {
      await db.execute("INSERT INTO shop_storefronts (shop_id, settings, revision, logo_image, cover_image) VALUES (?, ?, 1, ?, ?)",
        [shopId, json, logo ?? null, cover ?? null]);
      return true;
    } catch (error) {
      if ((error as { code?: string }).code === "ER_DUP_ENTRY") return false;
      throw error;
    }
  }
  const [result] = await db.execute<ResultSetHeader>(`UPDATE shop_storefronts SET settings = ?, revision = revision + 1,
    logo_image = CASE WHEN ? THEN logo_image ELSE ? END, cover_image = CASE WHEN ? THEN cover_image ELSE ? END
    WHERE shop_id = ? AND revision = ?`, [json, logo === undefined, logo ?? null, cover === undefined, cover ?? null, shopId, revision]);
  return result.affectedRows === 1;
}
