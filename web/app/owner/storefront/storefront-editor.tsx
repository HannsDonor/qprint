"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight, Check, Copy, ImagePlus } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import ShopStorefront from "@/components/shop-storefront";
import { normalizeStorefrontAccent, parseStorefrontSettings, storefrontAccent, storefrontImagePath, storefrontLimits, storefrontPalettes, storefrontPath,
  type StorefrontAppearance, type StorefrontAsset, type StorefrontSettings, type StorefrontShop } from "@/lib/shop-storefront";
import "./storefront-editor.css";

type ImageEdit = { action: "keep" | "remove" } | { action: "upload"; file: File; url: string };
const assets = ["logo", "cover"] as const;
const keepImages: Record<StorefrontAsset, ImageEdit> = { logo: { action: "keep" }, cover: { action: "keep" } };
const imageLabels = { logo: "Shop logo", cover: "Cover photo" };
const imageTypes = "image/png,image/jpeg,image/webp";
const layouts = [{ key: "split", label: "Split" }, { key: "banner", label: "Banner" }] as const;

export default function StorefrontEditor({ shop, appearance }: { shop: StorefrontShop; appearance: StorefrontAppearance & { canPublish: boolean } }) {
  const [published, setPublished] = useState<StorefrontAppearance>(appearance);
  const [settings, setSettings] = useState(appearance.settings);
  const [images, setImages] = useState(keepImages);
  const [panel, setPanel] = useState<"edit" | "preview">("edit");
  const [phone, setPhone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [imageErrors, setImageErrors] = useState<Partial<Record<StorefrontAsset, string>>>({});
  const [shareUrl, setShareUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const blobs = useRef<Partial<Record<StorefrontAsset, string>>>({});
  const publishLock = useRef(false);
  const studio = useRef<HTMLDivElement>(null);
  const publicPath = storefrontPath(shop.id);
  const dirty = JSON.stringify(settings) !== JSON.stringify(published.settings) || assets.some((asset) => images[asset].action !== "keep");
  const previewSettings = settings.palette === "custom" && !normalizeStorefrontAccent(settings.accent)
    ? { ...settings, accent: storefrontAccent(published.settings) } : settings;

  useEffect(() => {
    const urls = blobs.current;
    return () => { for (const url of Object.values(urls)) URL.revokeObjectURL(url); };
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    function guardOwnerNavigation(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target instanceof Element ? event.target : null;
      const link = target?.closest<HTMLAnchorElement>("a[href]");
      const signOut = target?.closest("button.owner-logout");
      const sameTab = link && (!link.target || link.target === "_self") && !link.hasAttribute("download")
        && link.origin === window.location.origin && link.pathname !== window.location.pathname;
      if ((sameTab || signOut) && !window.confirm("Leave the storefront editor? Your unpublished changes will be lost.")) {
        event.preventDefault();
        event.stopPropagation();
      }
    }
    const ownerWorkspace = studio.current?.closest<HTMLElement>(".owner-app");
    ownerWorkspace?.addEventListener("click", guardOwnerNavigation, true);
    window.addEventListener("beforeunload", warn);
    return () => {
      ownerWorkspace?.removeEventListener("click", guardOwnerNavigation, true);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty]);

  function clearStatus() { setError(""); setMessage(""); }

  function updateSettings(value: Partial<StorefrontSettings>) {
    setSettings((current) => ({ ...current, ...value }));
    clearStatus();
  }

  function imageUrl(asset: StorefrontAsset) {
    const edit = images[asset];
    if (edit.action === "upload") return edit.url;
    if (edit.action === "remove") return undefined;
    const exists = asset === "logo" ? published.hasLogo : published.hasCover;
    return exists ? storefrontImagePath(shop.id, asset, published.revision) : undefined;
  }

  function changeImage(asset: StorefrontAsset, edit: ImageEdit) {
    const prior = blobs.current[asset];
    if (prior) URL.revokeObjectURL(prior);
    blobs.current[asset] = edit.action === "upload" ? edit.url : undefined;
    setImages((current) => ({ ...current, [asset]: edit }));
    setImageErrors((current) => ({ ...current, [asset]: undefined }));
    clearStatus();
  }

  function chooseImage(asset: StorefrontAsset, event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (!imageTypes.split(",").includes(file.type) || !file.size || file.size > storefrontLimits.imageBytes) {
      setImageErrors((current) => ({ ...current, [asset]: "Choose a PNG, JPG, or WebP image up to 3 MB." }));
      return;
    }
    changeImage(asset, { action: "upload", file, url: URL.createObjectURL(file) });
  }

  function discardEdits() {
    for (const asset of assets) changeImage(asset, { action: "keep" });
    setSettings(published.settings);
  }

  function showPanel(next: "edit" | "preview") {
    if (panel === next) return;
    setPanel(next);
    requestAnimationFrame(() => studio.current?.scrollIntoView({ block: "start", behavior: "instant" }));
  }

  async function copyLink() {
    const url = new URL(publicPath, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setShareUrl("");
    } catch {
      setShareUrl(url);
      setCopied(false);
    }
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || publishLock.current || !appearance.canPublish) return;
    const next = parseStorefrontSettings(settings);
    if (!next) { setError("Enter a six-digit hex color and check the length of your shop copy."); return; }
    publishLock.current = true;
    setBusy(true);
    clearStatus();
    const body = new FormData();
    body.set("settings", JSON.stringify(next));
    body.set("revision", String(published.revision));
    for (const asset of assets) {
      const edit = images[asset];
      body.set(`${asset}Action`, edit.action);
      if (edit.action === "upload") body.set(asset, edit.file);
    }
    try {
      const response = await fetch("/api/owner/storefront", { method: "PUT", body });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) throw new Error(result?.error ?? "Could not publish the storefront. Try again.");
      setPublished(result);
      setSettings(result.settings);
      for (const asset of assets) changeImage(asset, { action: "keep" });
      setMessage("Your storefront is live.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not publish the storefront. Try again.");
    } finally {
      setBusy(false);
      publishLock.current = false;
    }
  }

  return <>
    <header className="owner-page-heading storefront-editor-heading">
      <div><h1>Customize storefront</h1><p>Design the page customers see when they visit your shop.</p></div>
      <div className="storefront-editor-actions">
        <Link className="owner-secondary-link" href={publicPath} target="_blank" rel="noopener" prefetch={false}>View live <ArrowUpRight size={16} aria-hidden="true" /></Link>
        <button className="owner-secondary-link" type="button" onClick={() => void copyLink()}>{copied ? <Check size={16} /> : <Copy size={16} />} {copied ? "Link copied" : "Copy link"}</button>
      </div>
    </header>
    {shareUrl && <label className="storefront-share-link">Storefront link<input readOnly value={shareUrl} onFocus={(event) => event.target.select()} /></label>}
    {!appearance.canPublish && <p className="storefront-editor-error" role="status">Apply the QPrint database update to enable publishing.</p>}
    <div className="storefront-editor-switch" role="group" aria-label="Storefront editor view">
      <button type="button" aria-pressed={panel === "edit"} onClick={() => showPanel("edit")}>Edit design</button>
      <button type="button" aria-pressed={panel === "preview"} onClick={() => showPanel("preview")}>Preview</button>
    </div>
    <div className="storefront-studio" data-panel={panel} ref={studio}>
      <form className="storefront-editor-form" onSubmit={publish} aria-label="Storefront design">
        <fieldset className="storefront-editor-fields" disabled={busy}>
          <div className="storefront-editor-group">
            <h2>Theme</h2>
            <fieldset className="storefront-palette"><legend>Accent color</legend>
              <div className="storefront-palette-list">
                {storefrontPalettes.map(({ key, label, color }) => <label key={key}>
                  <input className="sr-only" name="storefront-palette" type="radio" checked={settings.palette === key} onChange={() => updateSettings({ palette: key })} />
                  <span className="storefront-swatch" style={{ backgroundColor: color }} aria-hidden="true" />{label}
                </label>)}
                <label className="storefront-palette-custom">
                  <input className="sr-only" name="storefront-palette" type="radio" checked={settings.palette === "custom"}
                    onChange={() => updateSettings({ palette: "custom", accent: storefrontAccent(settings) })} />
                  <span className="storefront-swatch storefront-swatch-spectrum" aria-hidden="true" />Custom
                </label>
              </div>
            </fieldset>
            {settings.palette === "custom" && <div className="storefront-color-input">
              <input type="color" aria-label="Pick an accent color" value={storefrontAccent(previewSettings)} onChange={(event) => updateSettings({ accent: event.target.value })} />
              <label>Hex color<input value={settings.accent} spellCheck={false} maxLength={7} required pattern="#?[a-fA-F0-9]{6}"
                onChange={(event) => updateSettings({ accent: event.target.value })} /></label>
            </div>}
            <fieldset className="storefront-layout-choice"><legend>Header layout</legend>
              <div>{layouts.map(({ key, label }) => <label key={key}>
                <input className="sr-only" name="storefront-layout" type="radio" checked={settings.layout === key} onChange={() => updateSettings({ layout: key })} />
                <span className="storefront-layout-icon" data-layout={key} aria-hidden="true"><i /><i /></span>{label}
              </label>)}</div>
            </fieldset>
          </div>
          <div className="storefront-editor-group">
            <h2>Images</h2><p>PNG, JPG, or WebP up to 3 MB each.</p>
            {assets.map((asset) => {
              const url = imageUrl(asset);
              return <div className="storefront-image-field" key={asset} data-asset={asset}>
                <span className="storefront-editor-thumb" aria-hidden="true">{url ? <Image src={url} fill unoptimized alt="" /> : <ImagePlus size={21} />}</span>
                <div><label className="storefront-image-picker">
                  <input className="sr-only" type="file" accept={imageTypes} onChange={(event) => chooseImage(asset, event)} />
                  {url ? "Replace" : "Upload"} {imageLabels[asset].toLowerCase()}
                </label>
                {url && <button type="button" className="storefront-remove-image" onClick={() => changeImage(asset, { action: "remove" })}
                  aria-label={`Remove ${imageLabels[asset].toLowerCase()}`}>Remove</button>}</div>
                {imageErrors[asset] && <p className="storefront-editor-error" role="alert">{imageErrors[asset]}</p>}
              </div>;
            })}
          </div>
          <div className="storefront-editor-group">
            <h2>Shop copy</h2>
            <label className="storefront-text-field">Tagline<input value={settings.tagline} maxLength={storefrontLimits.tagline} placeholder="A short line under your shop name"
              onChange={(event) => updateSettings({ tagline: event.target.value })} /></label>
            <label className="storefront-about-toggle"><input type="checkbox" checked={!settings.hideAbout}
              onChange={(event) => updateSettings({ hideAbout: !event.target.checked })} /> Show About section</label>
            {!settings.hideAbout && <label className="storefront-text-field">About your shop<textarea value={settings.about} maxLength={storefrontLimits.about} rows={4}
              placeholder={shop.description ?? "Tell customers what your shop is known for."} onChange={(event) => updateSettings({ about: event.target.value })} /></label>}
          </div>
        </fieldset>
        <div className="storefront-publish">
          {error && <p className="storefront-editor-error" role="alert">{error}</p>}
          {message && <p className="storefront-publish-status" role="status"><Check size={17} aria-hidden="true" /> {message}</p>}
          <div><button className="storefront-publish-button" type="submit" disabled={!dirty || busy || !appearance.canPublish}>{busy ? "Publishing…" : "Publish changes"}</button>
            {dirty && <button className="storefront-discard-button" type="button" disabled={busy} onClick={discardEdits}>Discard edits</button>}</div>
        </div>
      </form>
      <section className="storefront-editor-preview" aria-labelledby="storefront-preview-title" data-phone={phone}>
        <header>
          <div><h2 id="storefront-preview-title">Preview</h2><span>{dirty ? "Unpublished changes" : "Published design"}</span></div>
          <div className="storefront-preview-size" role="group" aria-label="Preview width">
            <button type="button" aria-pressed={!phone} onClick={() => setPhone(false)}>Fit</button>
            <button type="button" aria-pressed={phone} onClick={() => setPhone(true)}>Phone</button>
          </div>
        </header>
        <div className="storefront-preview-stage">
          <ShopStorefront shop={shop} settings={previewSettings} logo={imageUrl("logo")} cover={imageUrl("cover")} preview />
        </div>
      </section>
    </div>
  </>;
}
