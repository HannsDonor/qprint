# Landing Page Printer Animation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show each character in `TAP-AND-GO` on a paper that flies above the lowered landing page printer, with “Print smart, stress less” below it.

**Architecture:** Keep the existing printer artwork and feed animation. Make `HomePrintDemo` a small client component that reveals the ten character sheets in order and restarts after a short hold; use CSS keyframes for their flight and static CSS for reduced motion.

**Tech Stack:** Next.js 16.4.6, React 19.3.0, CSS.

**Spec:** [2026-12-09-printer-animation-design.md](../specs/2026-12-09-printer-animation-design.md)

## Global Constraints

- Use the existing `web/app/home-print-demo.tsx` and `web/app/home.css`.
- Keep both hyphens as individual papers and preserve the exact phrase `TAP-AND-GO`.
- Add no dependencies and do not change shop search or print flows.
- Reduced-motion preference shows a static completed word.

## Review Focus

- Reduced-motion preference: all papers and the tagline remain visible without movement.
- Narrow screens: the ten-paper row stays inside the hero stage.
- Server render and hydration: the initial count renders consistently before the client sequence starts.
- Cycle reset: the completed phrase holds, clears, and starts again in order.
- Accessibility: the decorative animation has an accessible description of the printer, phrase, and tagline.

These are review points for the UI. No automated tests are planned for this visual change.

---

### Task 1: Sequence and style the letter papers

**Files:**
- Modify: `web/app/home-print-demo.tsx`
- Modify: `web/app/home.css`

**Interfaces:**
- `HomePrintDemo` remains the default export imported by `web/app/page.tsx`.
- The component renders one paper per character in `TAP-AND-GO`, with the tagline “Print smart, stress less”.

- [x] **Step 1: Add the ordered paper sequence in `HomePrintDemo`**

  Convert the component to a client component. Use the fixed ten-character phrase, reveal one paper on a short timer, hold the finished row briefly, then reset the count and repeat. Preserve the existing input sheet and printer image; replace the output logo sheet with the letter papers. Update the accessible label to describe the animation and tagline.

- [x] **Step 2: Position the hero and animate paper flight in `home.css`**

  Increase the demo stage height, move `.home-printer` down, and position a compact row of paper cards with the tagline below the row and above the printer. Animate each newly revealed paper from the printer output to its final slot, keep previous papers in place, and let the existing feed sheet continue moving. Under `prefers-reduced-motion: reduce`, show the complete row and tagline without animation.

- [x] **Step 3: Review the changed files against the five UI conditions above**

  Review the JSX, timer cleanup, paper positions, responsive CSS, reduced-motion CSS, and accessible label. Do not add or run automated tests for this visual change.
