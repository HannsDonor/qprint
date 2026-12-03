"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useEffect } from "react";

export default function LoginForm({ returnTo }: { returnTo?: string }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/session", { cache: "no-store" }).then(async (response) => {
      if (!active || !response.ok) return;
      const body = await response.json();
      if (body.authenticated) router.replace(returnTo ?? "/owner");
    }).catch(() => undefined);
    return () => { active = false; };
  }, [router, returnTo]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not sign in.");
      router.replace(body.redirectTo === "/register/shop" ? body.redirectTo : returnTo ?? body.redirectTo ?? "/owner");
      router.refresh();
    } catch (signInError) {
      setError(signInError instanceof Error ? signInError.message : "Could not sign in.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="login-card" aria-labelledby="login-title">
      <h1 id="login-title">Shop sign in</h1>
      <form className="login-form" onSubmit={signIn}>
        <label htmlFor="owner-email">Email address</label>
        <input id="owner-email" type="email" autoComplete="username" required maxLength={190} value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@yourshop.com" />
        <label htmlFor="owner-password">Password</label>
        <input id="owner-password" type="password" autoComplete="current-password" required maxLength={1024} value={password} onChange={(event) => setPassword(event.target.value)} />
        {error && <div className="login-error" role="alert">{error}</div>}
        <button type="submit" className="login-submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>
      <div className="login-register-link">
        <Link href="/register/shop" className="login-back">Register shop</Link>
      </div>
    </section>
  );
}
