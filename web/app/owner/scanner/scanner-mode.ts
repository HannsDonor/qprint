import type { OwnerSession } from "@/lib/session";

const ownerPages = ["/owner", "/owner/services", "/owner/orders", "/owner/queue", "/owner/storefront"];

export function scannerMode(pathname: string, role: OwnerSession["role"]) {
  if (pathname === "/owner/scanner" && (role === "shop_owner" || role === "shop_counter")) return "counter";
  return role === "shop_owner" && ownerPages.includes(pathname) ? "background" : "off";
}

export function readPickupQr(value: string, background = false) {
  try {
    const { jobCode, qrToken } = JSON.parse(value);
    if (typeof jobCode !== "string" || !jobCode.trim() || typeof qrToken !== "string" || !qrToken) return null;
    if (background && (!/^QP-[a-f\d]{10}$/i.test(jobCode) || !/^[\w-]{43}$/.test(qrToken))) return null;
    return { jobCode, qrToken };
  } catch {
    // Legacy token-only images can be paired with a job code on the scanner page.
    return null;
  }
}
