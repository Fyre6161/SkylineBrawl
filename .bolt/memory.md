# Project memory

## Product intent & audience

- Browser-based game built with Vite + React.
- Game flow: title menu → match setup → online lobby → in-game match with HUD, plus settings, controls guide, pause/results/connection-lost overlays, and on-screen touch controls for mobile play.
- Supports online multiplayer (lobby, connection handling) and a "Chaos Mode" variant.
- Audience plays across desktop and touch devices.

## Brand personality & voice

- Bold, arcade-inspired game aesthetic: big, bold, gold uppercase text for primary buttons and main CTAs.
- Voice is energetic and game-like; UI copy favors uppercase labels and badges.

## Visual design & UX direction

- Dark theme with gold as the primary accent color (including checkbox checked state).
- Overlays (pause, results, connection lost) share a consistent dimmed, blurred backdrop; prefer one shared modal-overlay pattern over per-screen tints.
- Iconography: clean SVG icon style; avoid emoji in tabs, tips, or buttons.
- HUD icon buttons have a neutral hover (no gold hover on non-primary icon buttons).
- Touch controls: action buttons sized uniformly (e.g., Special matches other action buttons); controls layer needs correct z-index stacking.
- Badges/chips: proper dark fill + visible border for alt key badges; avoid sub-pixel padding that squashes label text.
- Primary action buttons should be large, bold, gold, uppercase across all screens.

## Decisions, constraints & rationale

- A full UI consistency pass was completed across all screens (menus, HUD, overlays, controls guide, touch controls); build passes.
- Valid CSS color tokens must be used everywhere — an invalid color previously left alt key badges unfilled.
- Verification is code-only; user should visually confirm in preview since the assistant cannot see rendered output.
- No authentication flows identified so far.

## Open questions & assumptions

- Exact game genre/mechanics beyond "Chaos Mode" not yet stated by user.
- Whether a shared design-token/theme file should be introduced to prevent future color/spacing drift (current fixes were per-file).
- Accessibility requirements (contrast, screen-reader labels) not yet discussed.