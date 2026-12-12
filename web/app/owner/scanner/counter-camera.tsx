"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CameraOff, ScanLine, StopCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { createQrReader } from "./scan-qr";
import { rememberCameraAutoStart, shouldAutoStartCamera } from "./camera-preference";

type CameraState = "off" | "opening" | "active";
const frameInterval = 180;
const cameraPreference = "qprint-counter-camera";

function savedCameraId() {
  try { return window.localStorage.getItem(cameraPreference) ?? ""; } catch { return ""; }
}

function saveCameraId(value: string) {
  try { window.localStorage.setItem(cameraPreference, value); } catch { /* Camera selection still works on this page. */ }
}

function cameraStorage() {
  try { return window.localStorage; } catch { return undefined; }
}

async function listCameras() {
  const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
  return (devices ?? []).filter((device) => device.kind === "videoinput" && device.deviceId);
}

export function useCounterCamera(paused: boolean, onRead: (code: string) => void, upload: React.ReactNode) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const reader = useRef<ReturnType<typeof createQrReader> | null>(null);
  const opening = useRef<AbortController | null>(null);
  const lastRead = useRef<string | null>(null);
  const [state, setState] = useState<CameraState>("off");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [cameraId, setCameraId] = useState("");
  const [error, setError] = useState("");

  // The decoder stays mounted in the owner layout. Only the preview follows the scanner page.
  const attachPreview = useCallback((preview: HTMLVideoElement | null) => {
    if (!preview || state !== "active") return;
    preview.srcObject = streamRef.current;
    return () => { preview.srcObject = null; };
  }, [state]);

  useEffect(() => {
    const readQr = reader.current;
    if (state !== "active" || paused || !readQr) return;
    let clearFrames = 0;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!streamRef.current || !video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

      const code = readQr(video, video.videoWidth, video.videoHeight);
      if (!code) {
        // Give the previous customer time to move their phone out of view.
        if (++clearFrames >= 6) lastRead.current = null;
        return;
      }

      clearFrames = 0;
      if (lastRead.current === code) return;
      lastRead.current = code;
      onRead(code);
    }, frameInterval);
    return () => window.clearInterval(timer);
  }, [onRead, paused, state]);

  const stopCamera = useCallback(() => {
    opening.current?.abort();
    opening.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    reader.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    lastRead.current = null;
    setState("off");
  }, []);

  const startCamera = useCallback(async (selectedCamera: string) => {
    const video = videoRef.current;
    if (!video || opening.current || streamRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Camera access requires HTTPS or localhost. You can still enter the QR details manually.");
      return;
    }

    const request = new AbortController();
    opening.current = request;
    setState("opening");
    setError("");
    try {
      reader.current = createQrReader();
      const stream = await navigator.mediaDevices.getUserMedia({ video: selectedCamera ? { deviceId: { exact: selectedCamera } } : true, audio: false }).catch((failure: unknown) => {
        if (request.signal.aborted || !selectedCamera || !(failure instanceof Error)
          || !["NotFoundError", "OverconstrainedError"].includes(failure.name)) throw failure;
        setCameraId("");
        saveCameraId("");
        return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      });
      if (request.signal.aborted) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      stream.getVideoTracks().forEach((track) => track.addEventListener("ended", () => {
        if (streamRef.current !== stream) return;
        stopCamera();
        setError("The camera was disconnected. Start the scanner again when it is available.");
      }, { once: true }));
      video.srcObject = stream;
      await video.play();
      if (request.signal.aborted) return;

      setState("active");
      const cameras = await listCameras();
      if (streamRef.current === stream) setDevices(cameras);
    } catch (failure) {
      if (request.signal.aborted) return;
      stopCamera();
      setError(failure instanceof Error && failure.name === "NotAllowedError"
        ? "Allow camera access in your browser, then start the scanner again."
        : "Could not open the selected camera. Check the connection or choose another camera.");
    } finally {
      if (opening.current === request) opening.current = null;
    }
  }, [stopCamera]);

  useEffect(() => {
    let mounted = true;
    const video = videoRef.current;
    void listCameras().then((cameras) => { if (mounted && !streamRef.current) setDevices(cameras); });
    const timer = window.setTimeout(() => {
      const saved = savedCameraId();
      setCameraId(saved);
      if (shouldAutoStartCamera(cameraStorage())) void startCamera(saved);
    }, 0);
    return () => {
      mounted = false;
      window.clearTimeout(timer);
      opening.current?.abort();
      opening.current = null;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      reader.current = null;
      lastRead.current = null;
      if (video) video.srcObject = null;
    };
  }, [startCamera]);

  function selectCamera(value: string) {
    setCameraId(value);
    saveCameraId(value);
  }

  const ready = state === "active" && !paused;
  const label = state === "active" ? (ready ? "Ready for customer" : "Scan paused")
    : state === "opening" ? "Starting camera…" : "Scanner off";
  const enabled = state !== "off";
  function toggle() {
    rememberCameraAutoStart(!enabled, cameraStorage());
    if (enabled) stopCamera();
    else void startCamera(cameraId);
  }

  const control = <button type="button" role="switch" aria-checked={enabled} aria-label="QR scanner"
    className="scanner-toggle" data-ready={ready} onClick={toggle}
    title={enabled ? "Stop scanner" : error || "Start scanner"}>
    {enabled ? <Camera size={17} aria-hidden="true" /> : <CameraOff size={17} aria-hidden="true" />}
    <span>Scanner {state === "opening" ? "starting…" : ready ? "on" : enabled ? "paused" : "off"}</span>
    <span className="scanner-toggle-track" aria-hidden="true" />
  </button>;

  const panel = (
    <Card className="scanner-card">
      <CardHeader className="scanner-card-header">
        <div>
          <CardTitle className="scanner-card-title"><ScanLine /> Scan the customer’s order QR</CardTitle>
          <CardDescription>Scan once for payment and again when the customer receives the prints.</CardDescription>
        </div>
        <Badge variant={ready ? "default" : "secondary"} className="scanner-status-badge" role="status">{label}</Badge>
      </CardHeader>
      <CardContent className="scanner-controls">
        <div className="scanner-video-wrap">
          <video ref={attachPreview} autoPlay muted playsInline aria-label="Counter scanner camera preview" />
          {ready && <div className="scanner-frame" />}
          {state !== "active" && <span className="scanner-placeholder">{state === "opening" ? "Starting camera…" : "Camera off"}</span>}
        </div>
        <div className="scanner-actions">
          <p>{ready ? "Hold the order QR on your phone in front of the camera." : "Position the camera where customers can hold up their phones."}</p>
          <label className="scanner-field">Camera
            <select value={cameraId} disabled={state !== "off"} onChange={(event) => selectCamera(event.target.value)}>
              <option value="">Default camera</option>
              {devices.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Camera ${index + 1}`}</option>)}
            </select>
          </label>
          <div className="scanner-button-row">
            {state === "off"
              ? <Button type="button" onClick={toggle}><Camera /> Start camera</Button>
              : <Button type="button" variant="outline" onClick={toggle}><StopCircle /> Stop scanner</Button>}
            {upload}
          </div>
          {error && <p className="scanner-error" role="alert">{error}</p>}
        </div>
      </CardContent>
    </Card>
  );
  return { decoder: <video ref={videoRef} hidden muted playsInline />, control, panel, error };
}
