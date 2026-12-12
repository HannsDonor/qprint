"use client";

import dynamic from "next/dynamic";
import { orderTrackingPath } from "@/lib/order-tracking";
import LiveOrder from "../track/live-order";

const SaveToGoogleDrive = dynamic(() => import("./save-to-google-drive"));
const driveClientId = process.env.NEXT_PUBLIC_GOOGLE_DRIVE_CLIENT_ID?.trim();

export type OrderResult = {
  jobCode: string;
  qrToken: string;
  expiresAt: string;
  trackingExpiresAt: string;
  priority?: boolean;
};

export default function OrderConfirmation({ order, files, estimate }: { order: OrderResult; files: File[]; estimate?: string }) {
  return <>
    <LiveOrder hash={orderTrackingPath(order.jobCode, order.qrToken).slice("/track".length)} initial={order} estimate={estimate} />
    {driveClientId && files.length > 0 && <SaveToGoogleDrive clientId={driveClientId} files={files} />}
  </>;
}
