"use client";

import { useEffect, useState, type CSSProperties } from "react";

const phrases = ["QPRINT", "PRINT DOCS", "TAP & GRAB"];
const columns = 10;
const boards = phrases.map((phrase) => Array.from(phrase.padEnd(columns)).slice(0, columns));
const holdMs = 2400;
const flipMs = 260;
const staggerMs = 75;

export default function HomeSplitFlapTitle() {
  const [frame, setFrame] = useState({ from: 0, to: 0 });

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let index = 0;
    let timer: number;

    function advance() {
      const from = index;
      index = (index + 1) % boards.length;
      setFrame({ from, to: index });
      const finalChange = boards[index].findLastIndex((glyph, slot) => glyph !== boards[from][slot]);
      timer = window.setTimeout(() => {
        setFrame({ from: index, to: index });
        timer = window.setTimeout(advance, holdMs);
      }, finalChange * staggerMs + flipMs);
    }

    function updateMotion() {
      window.clearTimeout(timer);
      if (motion.matches) setFrame({ from: index, to: index });
      else timer = window.setTimeout(advance, holdMs);
    }

    if (!motion.matches) timer = window.setTimeout(advance, holdMs);
    motion.addEventListener("change", updateMotion);
    return () => {
      window.clearTimeout(timer);
      motion.removeEventListener("change", updateMotion);
    };
  }, []);

  return <h1 id="home-title" className="home-hero-copy">
    <span className="sr-only">Qprint</span>
    <span className="home-flap-board" aria-hidden="true" style={{
      "--home-flap-columns": columns,
      "--home-flap-duration": `${flipMs}ms`,
    } as CSSProperties}>
      {boards[frame.to].map((glyph, index) => {
        const previous = boards[frame.from][index];
        const changing = previous !== glyph;
        return <span className="home-flap-tile" key={index} style={{
          "--home-flap-delay": `${index * staggerMs}ms`,
        } as CSSProperties}>
          <span className="home-flap-face">{glyph}</span>
          {changing && <>
            <span className="home-flap-face home-flap-bottom">{previous}</span>
            <span className="home-flap-face home-flap-top home-flap-out">{previous}</span>
            <span className="home-flap-face home-flap-bottom home-flap-in">{glyph}</span>
          </>}
        </span>;
      })}
    </span>
  </h1>;
}
