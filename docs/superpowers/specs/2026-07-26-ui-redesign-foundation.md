# UI Redesign — Foundation Cycle (Cycle 1)

**Status:** Draft for review
**Date:** 2026-07-26
**Scope:** Design tokens, primitive components, app shell, dashboard page.
**Out of scope (later cycles):** case workspace, admin pages, reports, auth/profile.

---

## 1. Context & Problem

The RepairDesk UI has accumulated two structural problems:

1. **The design system is bypassed.** `tailwind.config.ts` declares a shadcn-style token system (`--primary`, `--card`, `--muted`, `--border`, etc.) but every page hardcodes raw Tailwind colors (`bg-blue-600`, `text-gray-700`). The tokens exist; nothing uses them.
2. **Dark mode is a patch.** Because pages hardcode colors, `globals.css` carries an 80-line CSS-override block (`.dark .bg-white { … }`, `.dark .text-gray-900 { … }`, …) to make dark mode work at all. This is brittle, leaks (every new color needs a new override), and is the root cause of the dark-mode readability bugs the audit flagged.

The visual aesthetic is also dated and inconsistent across pages — each screen hand-rolls its own cards, badges, and tables with slightly different spacing, radii, and color usage.

This cycle fixes the foundation: tokens, primitives, shell, and one reference page (the dashboard). Subsequent cycles compose those primitives to redesign the rest of the app.

## 2. Goals & Non-Goals

**Goals**
- Establish a single source of truth for color, typography, spacing, radius, and shadow via CSS variables.
- Build a small library of reusable React primitives (Card, Button, Badge, Stat, Input, Select, Textarea, Table, EmptyState, Avatar) that consume those tokens.
- Redesign the app shell (sidebar + topbar + breadcrumbs) and the dashboard page using the new system.
- Make dark mode fall out naturally from token usage, allowing the 80-line `globals.css` override patch to be deleted.
- Be fully responsive at 4 breakpoints (640/768/1024/1280) on every redesigned screen.

**Non-goals**
- Redesigning the case workspace, admin pages, reports, or auth/profile. (Those are separate cycles with their own specs.)
- Changing information architecture, routing, or backend behavior. This is presentation-layer only.
- Adding new features. The dashboard will show the same data, presented differently.
- Introducing a new dependency. No shadcn/ui CLI, no Workbox, no Radix primitives beyond `@radix-ui/react-dialog` (already installed and used by `confirm-modal.tsx`).

## 3. Design Decisions

| Decision | Choice | Why |
|---|---|---|
| Aesthetic | Notion/Stripe — friendly, rounded, card-forward | Suits a tool used by mixed-technical helpdesk staff and vendors; approachable. |
| Primary color | Keep blue `#2563eb` (unchanged) | Already in manifest, logo, all buttons. Low surprise for existing users. |
| Status palette | Emerald (ok) / Amber (warning) / Rose (danger) / Blue (info) / Slate (neutral) | Coordinated, color-blind-friendlier than red/green alone, distinct from primary. |
| Radius | `0.75rem` (12px) | "Friendly" feel without being pill-shaped; matches Notion/Stripe. |
| Typography | Noto Sans Thai (UI) + JetBrains Mono (codes/IDs/timestamps) | Noto Sans Thai already loaded; mono improves scannability of case numbers. |
| Responsive | Fully responsive, 4 breakpoints | Per user direction — every screen functional at every size. |
| Component approach | Hand-built primitives on existing Tailwind tokens (shadcn-style pattern, not the CLI) | Tailwind config already declares the tokens; we complete the wiring without pulling in the full shadcn CLI surface area. |
| Dashboard layout | Work-queue-led | Helpdesk tool's mental model is "what needs me now" — queue leads, stats are secondary. The SLA wiring shipped in the prior pass makes the queue meaningful. |

## 4. Design Tokens

All tokens are CSS variables defined in `globals.css` under `:root` (light) and `.dark` (dark). Tailwind's `theme.extend.colors` already maps them to utility classes (`bg-background`, `text-foreground`, `border-border`, etc.) via `hsl(var(--token))` — this mapping is preserved as-is so the existing utilities keep working. The `globals.css` rewrite changes only the variable *values* (and adds the new `--success`/`--warning`/`--sidebar*` variables), not the Tailwind wiring. Pages consume token classes (`bg-card`, `text-foreground`, etc.) and never hardcode hex values.

### 4.1 Color tokens

```css
:root {
  --background: 0 0% 100%;              /* white surfaces behind cards */
  --foreground: 222 47% 11%;            /* slate-900 text */
  --card: 0 0% 100%;
  --card-foreground: 222 47% 11%;
  --muted: 210 40% 96%;                 /* slate-100 subtle backgrounds */
  --muted-foreground: 215 16% 47%;      /* slate-500 secondary text */
  --border: 214 32% 91%;                /* slate-200 */
  --input: 214 32% 91%;
  --ring: 221 83% 53%;                  /* focus ring */
  --primary: 221 83% 53%;               /* blue-600 (unchanged brand) */
  --primary-foreground: 0 0% 100%;
  --primary-hover: 224 76% 48%;         /* blue-700 */
  --destructive: 0 84% 60%;             /* rose-500 */
  --destructive-foreground: 0 0% 100%;
  --success: 152 76% 40%;               /* emerald-600 */
  --warning: 38 92% 50%;                /* amber-500 */
  --sidebar: 0 0% 100%;
  --sidebar-foreground: 222 47% 11%;
  --sidebar-accent: 214 100% 95%;       /* blue-50 active item bg */
  --sidebar-accent-foreground: 224 76% 48%; /* blue-700 active item text */
}

.dark {
  --background: 222 47% 7%;             /* slate-950-ish */
  --foreground: 210 40% 98%;
  --card: 222 47% 11%;                  /* slate-900 */
  --card-foreground: 210 40% 98%;
  --muted: 217 33% 17%;                 /* slate-800 */
  --muted-foreground: 215 20% 65%;
  --border: 217 33% 20%;
  --input: 217 33% 20%;
  --ring: 213 94% 68%;                  /* blue-400 */
  --primary: 213 94% 68%;               /* blue-400 — brighter for dark */
  --primary-foreground: 222 47% 11%;
  --primary-hover: 217 91% 60%;         /* blue-450 */
  --destructive: 0 72% 51%;             /* rose-400 */
  --destructive-foreground: 222 47% 11%;
  --success: 152 57% 48%;               /* emerald-400 */
  --warning: 38 95% 56%;                /* amber-400 */
  --sidebar: 222 60% 5%;                /* slightly darker than main bg */
  --sidebar-foreground: 210 40% 98%;
  --sidebar-accent: 217 33% 17%;
  --sidebar-accent-foreground: 213 94% 68%;
}
```

**Note on token format:** HSL components (space-separated, no `hsl()` wrapper) — this matches the existing pattern in `globals.css` so the existing `hsl(var(--token))` Tailwind mappings continue to work.

### 4.2 Status palette mapping

Status colors are not separate tokens — they're the `success`/`warning`/`destructive`/`primary`/`muted-foreground` tokens applied via the Badge and Stat primitives with `color-mix` for the tinted background:

| Status | Foreground | Background tint | Used for |
|---|---|---|---|
| `ok` | `--success` | `color-mix(in srgb, --success 12%, transparent)` | resolved, SLA met |
| `warning` | `--warning` | `color-mix(in srgb, --warning 16%, transparent)` | on_hold, SLA at risk |
| `danger` | `--destructive` | `color-mix(in srgb, --destructive 12%, transparent)` | cancelled, SLA breached |
| `info` | `--primary` | `color-mix(in srgb, --primary 12%, transparent)` | responded, in_progress |
| `neutral` | `--muted-foreground` | `--muted` | pending, closed, default |

### 4.3 Typography, radius, shadow

- **Font families:** `--font-noto-sans-thai` (already wired in `tailwind.config.ts` as `font-sans`); add `JetBrains Mono` via `next/font/google` as `font-mono`. Type scale uses Tailwind defaults (`text-xs` … `text-3xl`).
- **Radius:** `--radius: 0.75rem` (12px). Tailwind config already maps `rounded-lg/md/sm` to derive from this.
- **Shadows:** define `--shadow-sm/md/lg` as CSS variables (the mockups use these exact values); map to Tailwind utilities via `theme.extend.boxShadow`.

## 5. Primitive Components

All live in `components/ui/`. Each is a simple React component that consumes Tailwind token classes — no Radix dependency except where an existing component (confirm-modal) already uses it.

### 5.1 Component inventory

| Component | File | Props (key) | Notes |
|---|---|---|---|
| `Card` | `card.tsx` | `className` | Container with `bg-card border-border rounded-lg shadow-sm`. Subcomponents: `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`. |
| `Button` | `button.tsx` | `variant: 'primary' \| 'default' \| 'ghost' \| 'danger'`, `size: 'default' \| 'sm'`, `loading` | Uses `cva` (class-variance-authority, already a dependency). |
| `Badge` | `badge.tsx` | `variant: 'neutral' \| 'info' \| 'ok' \| 'warning' \| 'danger'`, optional `dot` | Tinted background via `color-mix`. |
| `Stat` | `stat.tsx` | `icon`, `value`, `label`, `tone: 'blue' \| 'amber' \| 'rose' \| 'slate'` | The compact stat-strip card. |
| `Input` | `input.tsx` | standard input props, `error` | Focus ring via `box-shadow` with `color-mix` of `--ring`. |
| `Textarea` | `textarea.tsx` | standard, `error` | Same focus treatment as Input. |
| `Select` | `select.tsx` | standard select props | Styled native select (no Radix Select — keep it simple). |
| `Label` | `label.tsx` | `htmlFor`, `children` | Small, semibold. |
| `Table` | `table.tsx` | — | `Table`, `THead`, `TBody`, `TR`, `TH`, `TD` subcomponents. Uppercase header on `bg-muted`, hover row. |
| `EmptyState` | `empty-state.tsx` | `icon`, `title`, `description`, `action` | Centered emoji + heading + sub + CTA. Standardizes every "no data" view. |
| `Avatar` | `avatar.tsx` | `name`, `src?`, `size?` | Falls back to initials; primary-colored. |
| `IconButton` | `icon-button.tsx` | `icon`, `label`, `badge?` | 36×36 tile used in topbar (notifications, theme, profile). |

### 5.2 Existing components to preserve

- `components/ui/confirm-modal.tsx` — already uses Radix Dialog correctly. Keep as-is; may lightly restyle to match new tokens.
- `components/ui/skeletons.tsx` — keep, restyle to use `--muted`.

### 5.3 Existing components to delete

- The dark-mode override block in `globals.css` (lines ~37–82). Once pages use token classes, this entire block is dead code.

## 6. App Shell

Replaces `components/layout/app-layout.tsx` (preserving all behavior — auth gate, realtime notifications, role-filtered nav, theme toggle, sign-out, breadcrumbs).

### 6.1 Sidebar

- Width 260px on desktop, drawer on mobile (`≤900px`).
- **Brand block:** 36×36 primary-colored logo tile + name + sub-label.
- **Nav:** grouped by uppercase section headers (หลัก / รายงาน / การจัดการ). Each item: icon (18px, 70% opacity) + label. Active item: `bg-sidebar-accent` + `text-sidebar-accent-foreground` + icon at full opacity.
- **Count badges:** inline on items where useful (e.g. "เคสทั้งหมด" shows open count). Small neutral pill, right-aligned.
- **Collapsible groups:** chevron on the right; expanding shows children with left indent.
- **Footer:** avatar (initials fallback) + name + role label + compact sign-out IconButton.

### 6.2 Topbar

- Height 60px, sticky, `bg-background border-b border-border`.
- **Left:** mobile hamburger (visible `≤900px`) + breadcrumbs.
- **Right:** theme toggle, notifications bell (with red count ping when > 0), profile button.
- All right-side controls are `IconButton` (36×36, border + radius + hover bg).

### 6.3 Breadcrumbs

- Reuse existing `components/layout/breadcrumbs.tsx` logic (skip UUID segments) but restyle: parents in `text-muted-foreground`, current in `text-foreground font-medium`, `/` separator at 50% opacity.

### 6.4 Responsive behavior

| Breakpoint | Sidebar | Topbar | Content |
|---|---|---|---|
| ≥1024px | Fixed 260px | Full | Full width |
| 768–1024px | Fixed 260px | Full | Full width |
| ≤900px | Drawer (hamburger triggers) | Hamburger visible | Full width |
| ≤640px | Drawer | Compact | Reduced padding (16px) |

## 7. Dashboard Page

Replaces `app/page.tsx`. Same data sources (200-case fetch + computed stats), restructured layout.

### 7.1 Layout (top to bottom)

1. **Page header** — small breadcrumb context + "แดชบอร์ด" title.
2. **Compact stat strip** — 4 Stat cards in a row (เปิดอยู่ / ใกล้เกินกำหนด / เกินกำหนด / พักการดำเนินการ). Each: tinted icon tile + hero number + label. **Not the lead** — a glanceable strip.
3. **Work queue** (lead card) — prioritized list of cases needing attention. Sort: breached SLA first (rose dot), then warnings (amber dot), then new (slate dot). Each row: status dot + monospace case number + title + category + created time + status badge. Hover lifts the row.
4. **Charts row** (2-column grid) — weekly trend bars (left, wider) + category distribution donut with legend (right).

### 7.2 Responsive behavior

- Stat strip: 4 cols ≥1024px → 2 cols ≤1024px → 1 col ≤640px.
- Charts row: 2 cols ≥980px → stacked ≤980px.
- Work queue: hides secondary columns (category, created time) on ≤640px, keeps dot + case# + title + status badge.

### 7.3 Data sources (unchanged)

- Stats computed from `supabase.from('repair_cases').select('*').limit(200)` — same as today. (A future cycle should move aggregation server-side, but that's out of scope here.)
- Work queue: same 200-case fetch, filtered to non-terminal statuses, sorted by SLA severity.
- Charts: same weekly-trend and category-distribution computations.

## 8. Files Created / Modified

### Created
- `components/ui/{card,button,badge,stat,input,textarea,select,label,table,empty-state,avatar,icon-button}.tsx` (12 primitive files)
- `docs/mockups/{dashboard-preview,shell-and-primitives,case-detail}.html` (already written; kept as design reference)

### Modified
- `app/globals.css` — replace the existing token block with the new tokens (section 4.1); **delete** the 80-line dark-mode override block.
- `tailwind.config.ts` — extend with `boxShadow` mapping, `fontFamily.mono` (JetBrains Mono), and ensure the `sidebar*` colors are wired.
- `app/layout.tsx` — load JetBrains Mono via `next/font/google` alongside Noto Sans Thai; pass both font variables to `<html>`.
- `components/layout/app-layout.tsx` — full rewrite per section 6.
- `components/layout/breadcrumbs.tsx` — restyle to token classes.
- `app/page.tsx` — full rewrite per section 7.

### Touched opportunistically (restyled to tokens, not redesigned)
- `components/ui/confirm-modal.tsx` — update classes to tokens.
- `components/ui/skeletons.tsx` — update classes to tokens.

## 9. Build Sequence

1. **Tokens & config** — `globals.css` rewrite, `tailwind.config.ts` extension, `app/layout.tsx` font loading. No visual change yet; foundation for steps 2–4.
2. **Primitive components** — all 12 files in `components/ui/`. Self-contained, can be built and visually sanity-checked in isolation.
3. **App shell** — rewrite `app-layout.tsx` + `breadcrumbs.tsx`. Every existing page immediately gets the new shell; content stays old until its own cycle.
4. **Dashboard** — rewrite `app/page.tsx`. First full reference of the new system in production-shape.
5. **Cleanup** — restyle `confirm-modal.tsx` and `skeletons.tsx` to tokens (§5.2). The dark-mode override block in `globals.css` is **not** deleted in this cycle — see §11 for why.

## 10. Verification

(All blocked by no-Node-in-sandbox; user runs locally.)

- `npx tsc --noEmit` — typecheck.
- `npm run build` — production build.
- **Manual smoke tests:**
  - Dashboard renders correctly in light and dark.
  - Theme toggle persists across navigation.
  - Sidebar collapses to drawer at ≤900px; hamburger toggles it.
  - Dashboard restacks correctly at 1024/980/640 breakpoints.
  - Notification badge still updates via realtime subscription.
  - All 4 roles see the correct nav items.
  - Keyboard shortcut `Cmd/Ctrl+K` still routes to `/cases`.

## 11. Rollout & Migration Notes

**The dark-mode override block in `globals.css` cannot be deleted in this cycle.** Reason: the case workspace, admin pages, reports, and auth pages still hardcode raw Tailwind colors (`bg-blue-600`, etc.) and depend on those overrides for dark mode. Deleting the block in Cycle 1 would break dark mode on every page that hasn't been redesigned yet.

**Cycle 1 approach:** keep the override block in place. New pages (dashboard, shell, primitives) use semantic tokens and don't need the overrides — they coexist fine. The override block gets deleted in the **final** cycle, once every page has been migrated to tokens.

**Per-cycle migration:** each subsequent cycle (case workspace, admin, reports, auth) restyles its pages to use tokens. Once a page no longer hardcodes colors, it no longer depends on the override block. The override block shrinks as pages migrate.

**Backwards compatibility:** existing pages continue to work unchanged throughout. No big-bang rewrite; users see progressive improvement as each cycle ships.

## 12. Out of Scope (Future Cycles)

- **Cycle 2:** Case workspace — `/cases` list, `/cases/[id]` detail, `/cases/new`, `/cases/batch`. Adds `Timeline` component (previewed in the case-detail mockup). Most complex cycle.
- **Cycle 3:** Admin pages — `/admin/*`. Repetitive tables + forms; the primitives pay off most here.
- **Cycle 4:** Reports — `/reports`. Chart-heavy; needs its own card treatment for KPIs.
- **Cycle 5:** Auth & profile — `/login`, `/profile`. Sets the brand tone; lowest complexity.
- **Final cleanup:** delete the `globals.css` dark-mode override block once all pages are migrated.

## 13. Open Questions (none blocking)

- Should the dashboard charts use Recharts (already a dependency) or move to a lighter charting approach? **Default: keep Recharts**, restyle its theme to match tokens. Re-evaluate in Cycle 4 (reports) if performance is an issue.
- Should the sidebar support pinning/collapsing on desktop (like Linear)? **Default: no** — adds complexity for marginal benefit in an internal tool. Fixed 260px on desktop.
