import { Suspense } from "react";
import OwnerShell from "@/components/owner-shell";
import { getOwnerContext, getOwnerOrders } from "@/lib/owner-data";
import { collectedFileRetentionHours, paidFileRetentionDays, paymentWindowHours } from "@/lib/order-retention";
import { paymongoMerchant } from "@/lib/paymongo";
import OrdersList from "./orders-list";

async function OrdersContent() {
  const owner = await getOwnerContext();
  const orders = await getOwnerOrders(owner.shopId);
  return <OwnerShell ownerName={owner.fullName} shopName={owner.shopName} shopActive={owner.shopActive} active="orders">
    <div className="owner-page-content">
      <header className="owner-page-heading"><div><h1>Print orders</h1><p>Review orders and confirm payments for {owner.shopName}.</p></div></header>
      <section className="orders-panel" aria-label="Order history">
        {orders.length ? <OrdersList manualGcash={!paymongoMerchant(owner.shopId)} initialOrders={orders.map((order) => ({
          ...order,
          created_at: order.created_at.toISOString(),
          expires_at: order.expires_at?.toISOString() ?? null,
        }))} /> : <div className="owner-empty-state"><strong>No print orders yet</strong><p>New customer orders will appear here.</p></div>}
        <p className="orders-note">New orders have a {paymentWindowHours}-hour payment window. Paid files are kept for up to {paidFileRetentionDays} days from payment and deleted within {collectedFileRetentionHours} hours of pickup.</p>
      </section>
    </div>
  </OwnerShell>;
}

export default function OwnerOrdersPage() {
  return <Suspense fallback={<div className="owner-loading">Loading print orders…</div>}><OrdersContent /></Suspense>;
}
