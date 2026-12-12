import { Suspense } from "react";
import OwnerShell from "@/components/owner-shell";
import { getOwnerContext } from "@/lib/owner-data";
import { readStorefrontShop } from "@/lib/shop-storefront-data";
import StorefrontEditor from "./storefront-editor";

async function EditorPage() {
  const owner = await getOwnerContext();
  const data = await readStorefrontShop(owner.shopId);
  return <OwnerShell ownerName={owner.fullName} shopName={owner.shopName} shopActive={owner.shopActive} active="storefront">
    <div className="owner-page-content storefront-editor-page">
      {data ? <StorefrontEditor key={owner.shopId} shop={data.shop} appearance={data.appearance} />
        : <p role="status">Your storefront is unavailable. Refresh to try again.</p>}
    </div>
  </OwnerShell>;
}

export default function OwnerStorefrontPage() {
  return <Suspense fallback={<p className="owner-loading" role="status">Loading your storefront…</p>}><EditorPage /></Suspense>;
}
