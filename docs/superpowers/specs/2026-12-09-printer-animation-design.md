# Landing page printer animation

## Intent

Update the landing page hero so the printer sits lower, prints one paper for each character in `TAP-AND-GO`, and sends each paper smoothly into a row above the printer. Add the small, readable tagline “Print smart, stress less” beneath the letters.

## Approaches

- **Recommended: a short React sequence with CSS flight motion.** Reveal each letter paper in order, keep the completed word visible briefly, then repeat. This matches the requested order and keeps the paper flight smooth.
- **CSS-only staggered animation.** This avoids client state, but coordinating the completed word and clean loop reset is harder to maintain.
- **Static letter row.** This is simplest, but does not deliver the requested printing and flight sequence.

## Scope and constraints

- Keep the existing printer artwork, feed effect, and landing page styling.
- Lower the printer within a taller hero animation stage to make room for the word and tagline above it.
- Use one paper per character, including both hyphens; keep the complete word readable between cycles.
- Keep the animation decorative and honor reduced-motion preferences with a static completed word.
- No dependencies or changes to the shop search and print flow.

## Selected approach

The user approved the React sequence with CSS flight keyframes. The completed word holds briefly before the sequence repeats.
