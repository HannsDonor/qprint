import Image from "next/image";
import { MapPin, Phone } from "lucide-react";

export type ShopBadgeProps = { name: string; brand?: { logo?: string; accent: string }; contact?: string | null };

export default function ShopBadge({ name, brand, contact }: ShopBadgeProps) {
  const phone = contact?.replace(/[^+\d]/g, "");
  return <div className="order-selected-shop" style={brand ? { borderColor: brand.accent, backgroundColor: brand.accent + "0e" } : undefined}>
    {brand?.logo ? <Image unoptimized src={brand.logo} width={32} height={32} alt="" style={{ objectFit: "contain", width: 32, height: 32 }} /> : <MapPin size={16} aria-hidden="true" />}
    <strong>{name}</strong>
    {phone && /^\+?\d+$/.test(phone) && <a href={`tel:${phone}`} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      <Phone size={15} /> {contact}</a>}
  </div>;
}
