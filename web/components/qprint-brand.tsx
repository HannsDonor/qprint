import Image from "next/image";
import Link from "next/link";

export default function QPrintBrand({ className, preview = false, href = "/", linkLabel = "QPrint home" }: {
  className?: string;
  preview?: boolean;
  href?: string;
  linkLabel?: string;
}) {
  const brandClass = className ? `qprint-brand ${className}` : "qprint-brand";
  const logo = <>
    <Image className="qprint-brand-mark" src="/qprint-logo.png" alt="" width={36} height={29} unoptimized loading="eager" />
    <span>QPrint</span>
  </>;

  return preview
    ? <span className={brandClass}>{logo}</span>
    : <Link href={href} className={brandClass} aria-label={linkLabel}>{logo}</Link>;
}
