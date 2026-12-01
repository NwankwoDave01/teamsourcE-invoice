# TS-Flow landing-page visual updates

## Findings
- The landing page already has a trusted-company marquee and separate invoice-management and NRS showcase sections.
- Invoice management currently uses selectable product screenshots with an enlarge dialog; preserve that interaction and existing section copy.
- The NRS showcase already has a five-stage workflow, but it uses a TS-Flow mark instead of the supplied official NRS logo.
- Current logo cards have larger desktop dimensions and mobile overrides; reduce the cards and image area without changing the marquee behavior.

## Plan
1. Reduce trusted-company logo card width, height, padding and image area while keeping the current track alignment, animation, and small-screen scrolling.
2. Recompose the invoice-management visual with responsive React/CSS: a dashboard-focused presentation, compact mobile invoice summary, and connected workflow detail. Keep the existing copy, screenshot tabs, enlargement dialog and signup link; do not use either mockup as a page image.
3. Restyle the existing NRS showcase into a connected five-stage invoice flow inspired by the second mockup. Use the exact user-provided NRS logo, retain the current heading, copy, feature list and links, and adapt the visual from a horizontal desktop/tablet flow to a clear vertical mobile flow.
4. Verify desktop, tablet and mobile rendering, the official logo, marquee behavior, screenshot tabs/dialog, and existing links. Run available focused checks and report exact changed files and results.

## Technical scope
- Update `src/components/landing/ProductShowcases.tsx` and `src/components/landing/home.css` for the two showcase visuals.
- Update `src/components/landing/home.css` for logo sizing; only adjust `TrustedCompaniesMarquee.tsx` if its existing markup needs a minimal presentation-only change.
- Store the supplied NRS image through the project asset flow and commit its `.asset.json` pointer; do not substitute another emblem or embed the reference mockups.
- No changes to routes, business logic, APIs, authentication, data, or dependencies.