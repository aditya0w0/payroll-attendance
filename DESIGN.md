# AiraPay Design Direction (`DESIGN.md`)

> Design Read: Operational workforce attendance and daily payroll suite (Admin Desktop for macOS/Windows, Employee Android app, and minimal Web handoff) built on Apple Human Interface Guidelines (explicit owner direction, overriding R-30).
> Dial: ENERGY 1 / RHYTHM 2 / MOTION 2 (Intro Assistant uses choreographed single-play Apple spring transitions; data views stay MOTION 1)

## Brand & Visual Identity
- **Style Foundation**: Apple HIG (native desktop & mobile clarity, high-contrast system colors, crisp Hairline surfaces, tabular numerals for all timestamps and currency).
- **Identity Motif**: Structured operational precision: solid single-accent action hierarchy (`#0062C4` light / `#0066CC` solid fill, `#409CFF` dark ink), `tabular-nums` on every clock/KPI/currency figure, and calm card-plus-table groupings with zero decorative gradients, glows, or promotional clutter.
- **Language Policy**: Strict locale parity across Desktop (`en` and `id`) and unified Indonesian across Employee Android and Web handoff. Zero em dashes (`—`), zero AI buzzwords, zero fabricated stats or fake people.

## WCAG AA Accessible Color System (Verified >= 4.5:1 Normal Text, >= 3.0:1 UI Controls)

### Light Mode
- Canvas: `#F5F5F7` (Web/Desktop) / `#F2F2F7` (Android)
- Surface: `#FFFFFF` | Surface Alt: `#F9F9FB` | Sidebar: `#ECECF0`
- Primary Ink: `#1D1D1F` (16.83:1 on `#FFFFFF`)
- Secondary Ink: `#59595E` (6.98:1 on `#FFFFFF`, 5.82:1 on pill)
- Tertiary Ink: `#636368` (5.97:1 on `#FFFFFF`, 5.07:1 on `#ECECF0`)
- Control Border (inputs, outlined buttons): `#8E8E93` (3.26:1 on `#FFFFFF`)
- Primary Accent (text & solid fill): `#0062C4` (5.93:1 on `#FFFFFF`, 5.17:1 on 10% tint, 5.93:1 with white text)
- Hover Accent: `#0052A3`
- Semantic Success: `#167934` (5.50:1 on `#FFFFFF`, 4.99:1 on 12% tint)
- Semantic Warning: `#A65100` (5.53:1 on `#FFFFFF`, 5.02:1 on 12% tint)
- Semantic Danger: `#C5221F` (5.80:1 on `#FFFFFF`, 4.94:1 on 12% tint, 5.80:1 with white text)

### Dark Mode
- Canvas: `#000000` | Surface: `#1C1C1E` | Surface Alt: `#242426` / `#2C2C2E` | Sidebar: `#161618`
- Primary Ink: `#F5F5F7` (15.63:1 on `#1C1C1E`)
- Secondary Ink: `#AEAEB2` (7.86:1 on `#1C1C1E`)
- Tertiary Ink: `#98989D` (5.93:1 on `#1C1C1E`, 6.32:1 on `#161618`)
- Control Border: `#6E6E73` (3.24:1 on `#1C1C1E`)
- Primary Accent Text/Icon: `#409CFF` (6.01:1 on `#1C1C1E`, 4.84:1 on 18% tint)
- Solid Accent Fill (white text): `#0066CC` (5.57:1 with `#FFFFFF`)
- Semantic Success Text: `#30D158` (5.94:1 on 18% tint) | Solid Fill: `#167934` (5.50:1 with `#FFFFFF`)
- Semantic Warning Text: `#FF9F0A` (5.83:1 on 18% tint) | Solid Fill: `#A65100` (5.53:1 with `#FFFFFF`)
- Semantic Danger Text: `#FF6961` (4.89:1 on 18% tint) | Solid Fill: `#C5221F` (5.80:1 with `#FFFFFF`)

## Typography & Radius Scale
- **Typeface**: Native OS sans stack (`-apple-system`, `SF Pro Text`, `Segoe UI Variable`, `Roboto`) for immediate native fit and zero webfont layout shift; monospace strictly for QR tokens, license/join codes, and keyboard shortcuts.
- **Radius Hierarchy (4 tiers only)**:
  - `8px` (`rounded-lg`): compact buttons, nav rows, inputs, icon buttons
  - `12px` (`rounded-xl`): banners, grouped insets, secondary cards, Android buttons/inputs
  - `16px` (`rounded-2xl`): primary cards, sheets, dialogs, modals
  - `9999px` (`rounded-full`): status pills, avatars, toggle switches

## Accessibility & Motion Locks
- Base CSS layer sets `cursor: pointer` on enabled interactive elements and `cursor: not-allowed` on disabled controls.
- Every interactive control exposes a high-contrast `:focus-visible` ring (`2px` solid accent) in both themes; never `outline: none` without a visible replacement.
- Global `@media (prefers-reduced-motion: reduce)` and `<MotionConfig reducedMotion="user">` suppress non-essential transitions and animations.
- Intro Assistant motion purposes (R-19): directional slide transition (`±32px`, Apple cubic-bezier `[0.22, 1, 0.36, 1]`) conveys step orientation; single-play stagger (55ms) leads eye from artwork to heading to detail; shared `layoutId` spring pill anchors step progress; zero endless loops or floating glows.
- Mobile/touch targets meet `44x44px` minimum with clear separation; desktop compact icon controls meet at least `32x32px`.
- Every data view ships explicit loading (contextual), empty (cause + next action), and error (cause + retry) states.
