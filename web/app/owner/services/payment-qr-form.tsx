"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { readQrImage } from "../scanner/scan-qr";
import { SaveActions, SaveStatus, useSettingsSave } from "./settings-controls";

const endpoint = "/api/owner/payments/qr";
const status = { loading: "Checking…", error: "Could not load QR", missing: "No QR saved", ready: "QR saved" };

export default function PaymentQrForm() {
  const input = useRef<HTMLInputElement>(null);
  const [setup, setSetup] = useState<keyof typeof status>("loading");
  const [savedImage, setSavedImage] = useState<Blob | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const state = useSettingsSave(!!file);
  const invalidFile = !!file && (!file.size || file.size > 2 * 1024 * 1024 || !["image/png", "image/jpeg"].includes(file.type));
  const image = invalidFile ? null : file ?? savedImage;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const response = await fetch(endpoint, { signal: controller.signal, cache: "no-store" });
      if (response.status === 404) return setSetup("missing");
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) return setSetup("error");
      setSavedImage(await response.blob());
      setSetup("ready");
    }
    load().catch(() => { if (!controller.signal.aborted) setSetup("error"); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!image) return;
    const reader = new FileReader();
    reader.onload = () => setPreview(String(reader.result));
    reader.readAsDataURL(image);
    return () => reader.abort();
  }, [image]);

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || invalidFile) return;
    void state.save(async () => {
      const qr = await readQrImage(file).catch(() => null);
      if (!qr) throw new Error("No readable QR code was found. Upload a clear image of your GCash QR.");
      const body = new FormData();
      body.set("image", file);
      const response = await fetch(endpoint, { method: "PUT", body });
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not save the payment QR.");
      setSavedImage(file);
      setSetup("ready");
      setFile(null);
    });
  }

  return <form onSubmit={upload} aria-busy={state.busy}>
    <div className="payment-method">
      <div><h4>GCash</h4><p>Show your QR at the counter and confirm payment manually.</p></div>
      <span className="settings-badge" data-muted={setup !== "ready"}>{status[setup]}</span>
    </div>
    <div className="qr-upload">
      {image && preview && <Image unoptimized src={preview} alt={file ? "Selected QR preview" : "Saved GCash QR"}
        width={112} height={112} />}
      <div>
        <input ref={input} type="file" hidden aria-label="GCash QR image" accept="image/png,image/jpeg" disabled={state.busy}
          onChange={event => {
            const selected = event.target.files?.[0];
            if (selected) { state.reset(); setPreview(""); setFile(selected); }
            event.target.value = "";
          }} />
        <Button type="button" variant="outline" disabled={state.busy || setup === "loading"} onClick={() => input.current?.click()}>
          <Upload aria-hidden="true" /> {file ? "Choose another QR" : savedImage ? "Replace QR" : "Upload QR"}
        </Button>
        <small>{file ? file.name : "PNG or JPG, up to 2 MB"}</small>
      </div>
    </div>
    {invalidFile && <p className="settings-error" role="alert">Choose a PNG or JPG QR image up to 2 MB.</p>}
    {file ? <SaveActions state={state} invalid={invalidFile} label="Save QR"
      cancel={() => { state.reset(); setPreview(""); setFile(null); }} /> : <SaveStatus state={state} />}
  </form>;
}
