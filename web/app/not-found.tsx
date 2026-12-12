import Link from "next/link";
import QPrintBrand from "@/components/qprint-brand";
import "./register.css";

export default function NotFound() {
  return <main className="login-page qp-page-art">
    <header className="qp-topbar"><QPrintBrand /></header>
    <section className="login-card" aria-labelledby="missing-page-title">
      <h1 id="missing-page-title">Page not found</h1>
      <p className="login-intro">The page may have moved or the address may be incorrect.</p>
      <Link href="/" className="qp-nav-action">Back to home</Link>
    </section>
  </main>;
}
