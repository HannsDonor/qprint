"use client";

import { useEffect, useRef, type ReactNode } from "react";

const revealMs = 640;
const pulseMs = 580;

type Point = { x: number; y: number };
type Pixel = Point & { color: string; phase: number; edge: number };

export default function HomeShopPixelCard({ children }: { children: ReactNode }) {
  const card = useRef<HTMLLIElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const container = card.current;
    const surface = canvas.current;
    const context = surface?.getContext("2d");
    if (!container || !surface || !context) return;

    const palette = getComputedStyle(container);
    const glowColor = palette.getPropertyValue("--palette-aquamarine").trim();
    const pixelColors = [
      palette.getPropertyValue("--mint-100").trim(),
      palette.getPropertyValue("--mint-400").trim(),
      glowColor,
    ];

    // The PixelCard wave runs behind the shop's links and stops when the card leaves the viewport.
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const events = new AbortController();
    let pixels: Pixel[] = [];
    let width = 0;
    let height = 0;
    let diagonal = 1;
    let pointer: Point | null = null;
    let pulse: (Point & { time: number }) | null = null;
    let introAt = -Infinity;
    let playedIntro = false;
    let visible = false;
    let focused = false;
    let frame = 0;

    function draw(time: number) {
      if (!context || !width || !height) return;
      const animate = !motion.matches;
      const center = { x: width / 2, y: height / 2 };
      const highlight = pointer ?? (focused ? center : null);
      const pulseProgress = pulse ? (time - pulse.time) / pulseMs : Infinity;
      const introProgress = (time - introAt) / revealMs;
      context.clearRect(0, 0, width, height);

      if (animate && highlight) {
        const glow = context.createRadialGradient(highlight.x, highlight.y, 0, highlight.x, highlight.y, 160);
        glow.addColorStop(0, glowColor);
        glow.addColorStop(1, "transparent");
        context.fillStyle = glow;
        context.globalAlpha = 0.15;
        context.fillRect(0, 0, width, height);
      }

      for (const pixel of pixels) {
        const spread = Math.hypot(pixel.x - center.x, pixel.y - center.y) / diagonal;
        const reveal = animate && playedIntro ? Math.min(1, Math.max(0, introProgress * 1.8 - spread * 1.6)) : 1;
        const spotlight = animate && highlight ? Math.max(0, 1 - Math.hypot(pixel.x - highlight.x, pixel.y - highlight.y) / 150) : 0;
        const ring = animate && pulse && pulseProgress < 1
          ? Math.max(0, 1 - Math.abs(Math.hypot(pixel.x - pulse.x, pixel.y - pulse.y) - diagonal * pulseProgress) / 35) * (1 - pulseProgress)
          : 0;
        const twinkle = animate && (highlight || introProgress < 1) ? (1 + Math.sin(time / 230 + pixel.phase)) * 0.14 : 0;
        const size = 1 + pixel.edge * 1.2 + spotlight * 1.3 + ring * 1.4;
        context.globalAlpha = Math.min(1, reveal * (0.04 + pixel.edge * (0.24 + twinkle) + spotlight * 0.21 + ring * 0.38));
        context.fillStyle = pixel.color;
        context.fillRect(pixel.x - size / 2, pixel.y - size / 2, size, size);
      }
      context.globalAlpha = 1;
    }

    function tick(time: number) {
      frame = 0;
      draw(time);
      if (visible && !motion.matches && (pointer || focused || time - introAt < revealMs || (pulse && time - pulse.time < pulseMs))) {
        frame = requestAnimationFrame(tick);
      }
    }

    function refresh() {
      if (!frame && visible) frame = requestAnimationFrame(tick);
    }

    function resize() {
      if (!surface || !context) return;
      width = surface.clientWidth;
      height = surface.clientHeight;
      diagonal = Math.hypot(width, height) || 1;
      if (!width || !height) return;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      surface.width = Math.round(width * ratio);
      surface.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      pixels = [];
      for (let y = 5; y < height; y += 9) {
        for (let x = 5; x < width; x += 9) {
          const edge = 1 - Math.min(1, Math.min(x, y, width - x, height - y) / 85);
          pixels.push({ x, y, edge, color: pixelColors[Math.floor(Math.random() * pixelColors.length)], phase: Math.random() * 6.28 });
        }
      }
      draw(performance.now());
    }

    const localPoint = (event: PointerEvent) => {
      const bounds = container.getBoundingClientRect();
      return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    };

    const visibility = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (!visible) {
        cancelAnimationFrame(frame);
        frame = 0;
        return;
      }
      if (!playedIntro && !motion.matches) {
        playedIntro = true;
        introAt = performance.now();
      }
      refresh();
    });
    const size = new ResizeObserver(resize);
    visibility.observe(container);
    size.observe(surface);
    container.addEventListener("pointermove", (event) => {
      if (event.pointerType === "touch" || motion.matches) return;
      pointer = localPoint(event);
      refresh();
    }, { signal: events.signal });
    container.addEventListener("pointerleave", () => {
      pointer = null;
      refresh();
    }, { signal: events.signal });
    container.addEventListener("pointerdown", (event) => {
      if (motion.matches) return;
      pulse = { ...localPoint(event), time: performance.now() };
      refresh();
    }, { signal: events.signal });
    container.addEventListener("focusin", () => {
      focused = true;
      refresh();
    }, { signal: events.signal });
    container.addEventListener("focusout", (event) => {
      focused = event.relatedTarget instanceof Node && container.contains(event.relatedTarget);
      refresh();
    }, { signal: events.signal });
    motion.addEventListener("change", refresh, { signal: events.signal });

    return () => {
      cancelAnimationFrame(frame);
      events.abort();
      visibility.disconnect();
      size.disconnect();
    };
  }, []);

  return <li ref={card} className="home-shop-card">
    <canvas ref={canvas} className="home-shop-pixels" aria-hidden="true" />
    {children}
  </li>;
}
