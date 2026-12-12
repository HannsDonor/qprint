"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import "./home-print-demo.css";

const word = "QPRINT";
const sheetGap = 140;
const feedToSlot = 345;
const outputTime = 925;
const holdTime = 3400;

type Pose = [x: number, y: number, roll: number, pitch: number, yaw: number];

const atSlot: Pose = [0, 0, 0, 74, 0];
const letterAngles = [-4, -2, 1, -1, 2, 4];

function letterRest(index: number): Pose {
  const column = index - (word.length - 1) / 2;
  return [column * .312, .277 + Math.abs(column) * .019, letterAngles[index], 48, 0];
}

function paperPose([x, y, roll, pitch, yaw]: Pose) {
  return [
    `translate(calc(var(--printer-width) * ${x}), calc(var(--printer-width) * ${y}))`,
    `rotateZ(${roll}deg) rotateX(${pitch}deg) rotateY(${yaw}deg)`,
  ].join(" ");
}

function flightFrames(rest: Pose) {
  const [x, drop] = rest;
  const side = Math.sign(x);
  const gust = .025 + Math.random() * .035;
  const bank = side * (5 + Math.random() * 8);
  const poses: Pose[] = [
    atSlot,
    [-side * gust, drop * .13, -bank * .5, 68, bank * .35],
    [x * .46, drop * .41, bank, 55, -bank * .8],
    [x + side * gust, drop * .74, bank * .42, 42, bank * .65],
    [x - side * gust * .25, drop * .94, -bank * .3, 45, -bank * .28],
    rest,
  ];
  const frames: Keyframe[] = [];

  // Sample the curve up front so the browser only interpolates transforms during flight.
  const segments = poses.length - 1;
  const samples = 6;
  for (let segment = 0; segment < segments; segment++) {
    const from = poses[segment];
    const to = poses[segment + 1];
    const before = poses[segment - 1] ?? to;
    const after = poses[segment + 2] ?? from;
    for (let sample = 0; sample < samples; sample++) {
      const t = sample / samples;
      const t2 = t * t;
      const t3 = t2 * t;
      const pose = from.map((value, axis) => {
        const startVelocity = (to[axis] - before[axis]) * .46;
        const endVelocity = (after[axis] - value) * .46;
        return Number((
          (2 * t3 - 3 * t2 + 1) * value +
          (t3 - 2 * t2 + t) * startVelocity +
          (-2 * t3 + 3 * t2) * to[axis] +
          (t3 - t2) * endVelocity
        ).toFixed(4));
      }) as Pose;
      frames.push({ offset: (segment + t) / segments, transform: paperPose(pose) });
    }
  }

  frames.push({ offset: 1, transform: paperPose(rest) });
  return frames;
}

const feedFrames: Keyframe[] = [
  { transform: "translateY(10%)", opacity: 1, offset: 0, easing: "ease-in" },
  { transform: "translateY(24%)", opacity: 1, offset: .19, easing: "ease-in" },
  { transform: "translateY(100%)", opacity: 1, offset: .48 },
  { transform: "translateY(100%)", opacity: 0, offset: .5 },
  { transform: "translateY(24%)", opacity: 0, offset: .65 },
  { transform: "translateY(24%)", opacity: 1, offset: .68, easing: "ease-out" },
  { transform: "translateY(10%)", opacity: 1, offset: 1 },
];

const outputFrames: Keyframe[] = [
  { transform: "translateY(-100%)", offset: 0, easing: "ease-in" },
  { transform: "translateY(-82%)", offset: .26 },
  { transform: "translateY(-41%)", offset: .63, easing: "cubic-bezier(.25,.4,.72,.95)" },
  { transform: "translateY(0%)", offset: 1 },
];

export default function HomePrintDemo() {
  const sceneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const scene = sceneRef.current!;
    const sheets = Array.from(scene.querySelectorAll<HTMLElement>(".home-printer-page"));
    const feed = scene.querySelector<HTMLElement>(".home-printer-feed-sheet")!;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const canAnimate = typeof feed.animate === "function";
    let visible = false;
    let replay: number | undefined;
    const printing = new Map<HTMLElement, Animation[]>();

    function inView() {
      return visible && !document.hidden;
    }

    function clearReplay() {
      window.clearTimeout(replay);
      replay = undefined;
    }

    function holdWord() {
      scene.removeAttribute("data-printing");
      if (inView() && canAnimate && !motion.matches && replay === undefined) {
        replay = window.setTimeout(() => {
          replay = undefined;
          if (inView() && !motion.matches) printWord(90);
        }, holdTime);
      }
    }

    function clearAnimations(sheet: HTMLElement) {
      printing.get(sheet)?.forEach((animation) => {
        animation.onfinish = null;
        animation.cancel();
      });
      printing.delete(sheet);
    }

    function land(sheet: HTMLElement) {
      sheet.setAttribute("data-landed", "");
      sheet.removeAttribute("data-active");
      clearAnimations(sheet);
      if (!printing.size) holdWord();
    }

    function syncPlayback(animations: Animation[], playingInView: boolean) {
      animations.forEach((animation) => {
        if (!playingInView && animation.playState === "running") animation.pause();
        if (playingInView && animation.playState === "paused") animation.play();
      });
    }

    function printSheet(index: number, leadTime: number) {
      const sheet = sheets[index];
      sheet.setAttribute("data-active", "");
      const paper = sheet.querySelector<HTMLElement>(".home-printer-document")!;
      const curl = sheet.querySelector<HTMLElement>(".home-printer-curl")!;
      const ink = sheet.querySelector<HTMLElement>(".home-printer-ink")!;
      const feeding = feed.animate(feedFrames, { delay: leadTime, duration: 1160 });
      const output = paper.animate(outputFrames, { delay: leadTime + feedToSlot, duration: outputTime, fill: "both" });
      const outputAnimations = [feeding, output];
      printing.set(sheet, outputAnimations);
      syncPlayback(outputAnimations, inView());

      // Prepare the next sheet only after this one clears the slot.
      output.onfinish = () => {
        output.onfinish = null;
        feeding.cancel();
        const duration = 780 + Math.random() * 220;
        const airborne = sheet.animate(flightFrames(letterRest(index)), {
          duration, fill: "forwards",
        });
        airborne.onfinish = () => land(sheet);
        const flightAnimations = [
          output,
          ink.animate([{ opacity: 0 }, { opacity: 1 }], {
            delay: duration * .18, duration: duration * .28, fill: "both",
          }),
          curl.animate([
            { transform: "rotateX(0deg)" },
            { transform: "rotateX(-13deg)", offset: .28 },
            { transform: "rotateX(9deg)", offset: .64 },
            { transform: "rotateX(0deg)" },
          ], { duration, easing: "ease-in-out" }),
          airborne,
        ];
        printing.set(sheet, flightAnimations);
        syncPlayback(flightAnimations, inView());
        if (index + 1 < sheets.length) printSheet(index + 1, sheetGap);
      };
    }

    function printWord(leadTime: number) {
      scene.setAttribute("data-printing", "");
      sheets.forEach((sheet) => sheet.removeAttribute("data-landed"));
      printSheet(0, leadTime);
    }

    function updateMotion() {
      clearReplay();
      if (motion.matches || !canAnimate) {
        sheets.forEach(land);
      } else if (inView() && !printing.size) {
        printWord(480);
      }
    }

    function updateVisibility() {
      const playingInView = inView();
      scene.toggleAttribute("data-visible", playingInView);
      if (!playingInView) clearReplay();
      printing.forEach((animations) => syncPlayback(animations, playingInView));
      if (playingInView && canAnimate && !motion.matches && !printing.size) {
        if (sheets[0].hasAttribute("data-landed")) holdWord();
        else printWord(480);
      }
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      updateVisibility();
    }, { threshold: .15 });

    updateMotion();
    observer.observe(scene);
    document.addEventListener("visibilitychange", updateVisibility);
    motion.addEventListener("change", updateMotion);
    scene.setAttribute("data-ready", "");

    return () => {
      observer.disconnect();
      clearReplay();
      document.removeEventListener("visibilitychange", updateVisibility);
      motion.removeEventListener("change", updateMotion);
      sheets.forEach((sheet) => {
        clearAnimations(sheet);
        sheet.removeAttribute("data-active");
        sheet.removeAttribute("data-landed");
      });
      scene.removeAttribute("data-ready");
      scene.removeAttribute("data-visible");
      scene.removeAttribute("data-printing");
    };
  }, []);

  return (
    <div className="home-print-demo">
      <div ref={sceneRef} className="home-print-scene">
        <div className="home-printer" aria-hidden="true">
          <span className="home-printer-shadow" />
          <span className="home-printer-base" />
          <span className="home-printer-housing" />
          <span className="home-printer-lid" />
          <span className="home-printer-slot" />
          <span className="home-printer-output-tray" />
          <span className="home-printer-intake-slot" />
          <span className="home-printer-intake-back" />
          <span className="home-printer-intake">
            <span className="home-printer-stack" />
            <span className="home-printer-feed-sheet" />
          </span>
          <span className="home-printer-intake-lip" />
          <span className="home-printer-light" />
          {Array.from(word, (letter, index) => (
            <span
              key={letter}
              className="home-printer-page"
              style={{ "--paper-rest": paperPose(letterRest(index)) } as CSSProperties}
            >
              <span className="home-printer-page-track">
                <span className="home-printer-document">
                  <span className="home-printer-curl" />
                  <span className="home-printer-ink">{letter}</span>
                </span>
              </span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

