import type { Viewport } from "next";
import type { ReactNode } from "react";
import "./owner-base.css";
import "../owner-services.css";
import "../staff-theme.css";

export const viewport: Viewport = { themeColor: "#ffffff", colorScheme: "light" };

export default function OwnerLayout({ children }: { children: ReactNode }) {
  return <div className="qp-staff-theme qp-glass-theme qp-glass-canvas">{children}</div>;
}
