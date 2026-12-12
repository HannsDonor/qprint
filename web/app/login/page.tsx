import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import QPrintBrand from "@/components/qprint-brand";
import LoginForm from "./login-form";
import "../register.css";

export default function LoginPage() {
  return (
    <main className="login-page qp-page-art">
      <header className="qp-topbar">
        <QPrintBrand />
        <Link href="/" className="qp-nav-action">
          <ArrowLeft size={17} aria-hidden="true" /> Back to home
        </Link>
      </header>
      <LoginForm />
    </main>
  );
}
