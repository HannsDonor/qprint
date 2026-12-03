"use client";

import "../../register.css";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { formatShopContact, isRegistrationEmail, shopRegistrationErrors } from "@/lib/shop-registration";

function formatOwnerContact(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 11);
  return [digits.slice(0, 4), digits.slice(4, 7), digits.slice(7)].filter(Boolean).join(" ");
}

export default function ShopRegistrationPage() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ownerContact, setOwnerContact] = useState("");

  async function registerShop(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    const shopContact = String(body.shopContact ?? "").trim();
    const shopEmail = String(body.shopEmail ?? "").trim();
    const invalidFields = {
      email: !isRegistrationEmail(String(body.email ?? "")),
      shopContact: !!shopContact && !formatShopContact(shopContact),
      shopEmail: !!shopEmail && !isRegistrationEmail(shopEmail),
    };
    for (const field of Object.keys(shopRegistrationErrors) as (keyof typeof shopRegistrationErrors)[]) {
      const input = form.elements.namedItem(field);
      if (input instanceof HTMLInputElement) input.setCustomValidity(invalidFields[field] ? shopRegistrationErrors[field] : "");
    }
    if (!form.reportValidity()) return;

    setBusy(true);
    try {
      const response = await fetch("/api/auth/register-shop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Could not register the shop.");
      if (!result.ok) throw new Error(result.error ?? "Shop registered. Sign in to continue.");
      router.replace(result.redirectTo ?? "/owner");
      router.refresh();
    } catch (registerError) {
      setError(registerError instanceof Error ? registerError.message : "Could not register the shop.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="register-page">
      <header className="register-topbar">
        <Link href="/" className="order-brand" aria-label="QPrint home">
          <span className="order-brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
          <span>qprint<span>.</span></span>
        </Link>
        <Link href="/login" className="login-back">Shop sign in</Link>
      </header>
      <section className="register-shell" aria-labelledby="register-title">
        <div className="register-intro">
          <h1 id="register-title">Register shop</h1>
        </div>
        <form className="register-card" onSubmit={registerShop} onInput={(event) => {
          if (event.target instanceof HTMLInputElement) event.target.setCustomValidity("");
        }}>
          <p className="register-required-note">Fields marked with * are required.</p>
          <fieldset className="register-section">
            <legend>Owner account</legend>
            <div className="register-grid">
              <div className="register-field">
                <label htmlFor="ownerName">Full name *</label>
                <input id="ownerName" name="ownerName" autoComplete="name" required minLength={2} maxLength={150} />
              </div>
              <div className="register-field">
                <label htmlFor="email">Owner email address *</label>
                <input id="email" name="email" type="email" autoComplete="section-owner email" required maxLength={190} aria-describedby="owner-email-help" />
                <small id="owner-email-help">Use this email to sign in.</small>
              </div>
              <div className="register-field">
                <label htmlFor="password">Password *</label>
                <input id="password" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={1024} aria-describedby="registration-password-help" />
                <small id="registration-password-help">At least 8 characters. Existing owners can use their current password.</small>
              </div>
              <div className="register-field">
                <label htmlFor="ownerContact">Owner contact number</label>
                <input
                  id="ownerContact"
                  name="ownerContact"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel-national"
                  value={ownerContact}
                  onChange={(event) => setOwnerContact(formatOwnerContact(event.currentTarget.value))}
                  maxLength={13}
                  pattern="0[89][0-9]{2} [0-9]{3} [0-9]{4}"
                  placeholder="0917 123 4567"
                  title="Enter an 11-digit Philippine mobile number"
                  aria-describedby="owner-contact-help"
                />
                <small id="owner-contact-help">Enter 11 digits, such as 0917 123 4567.</small>
              </div>
            </div>
          </fieldset>

          <fieldset className="register-section">
            <legend>Shop details</legend>
            <div className="register-grid">
              <div className="register-field">
                <label htmlFor="shopName">Shop name *</label>
                <input id="shopName" name="shopName" required minLength={2} maxLength={150} />
              </div>
              <div className="register-field">
                <label htmlFor="shopAddress">Shop address *</label>
                <input id="shopAddress" name="shopAddress" required minLength={5} maxLength={10000} placeholder="Street, city, region" />
              </div>
              <div className="register-field">
                <label htmlFor="shopContact">Shop contact number</label>
                <input
                  id="shopContact"
                  name="shopContact"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="section-shop work tel-national"
                  placeholder="0917 123 4567"
                  aria-describedby="shop-contact-help"
                  onChange={(event) => {
                    const input = event.currentTarget;
                    const digits = input.value.replace(/\D/g, "").slice(0, 11);
                    if (input.value !== digits) input.value = digits;
                  }}
                  onBlur={(event) => {
                    const input = event.currentTarget;
                    const formatted = formatShopContact(input.value);
                    if (formatted) input.value = formatted;
                  }}
                />
                <small id="shop-contact-help">Use an 11-digit mobile number or a landline with area code, such as 043 234 5678.</small>
              </div>
              <div className="register-field">
                <label htmlFor="shopEmail">Shop email</label>
                <input id="shopEmail" name="shopEmail" type="email" autoComplete="section-shop work email" maxLength={190} placeholder="shop@example.com" aria-describedby="shop-email-help" />
                <small id="shop-email-help">For shop inquiries. Use your business email if you have one.</small>
              </div>
              <div className="register-field full-width">
                <label htmlFor="description">Shop description</label>
                <textarea id="description" name="description" rows={3} maxLength={20000} />
              </div>
            </div>
          </fieldset>

          {error && <div className="login-error" role="alert">{error}</div>}
          <button className="login-submit register-submit" type="submit" disabled={busy}>
            {busy ? "Creating your shop…" : "Create shop account"}
          </button>
          <p className="register-terms">By registering, you agree to QPrint&apos;s terms and privacy policy.</p>
        </form>
      </section>
    </main>
  );
}
