import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import LoginForm from "./login-form";
import "../register.css";

export default function LoginPage() {
  return (
    <main className="login-page">
      <header className="login-topbar">
        <Link href="/" className="order-brand" aria-label="QPrint home">
          <span className="order-brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
          <span>qprint<span>.</span></span>
        </Link>
        <Link href="/" className="login-back">
          <ArrowLeft size={17} aria-hidden="true" /> Back to home
        </Link>
      </header>
      <LoginForm />
    </main>
  );
}
