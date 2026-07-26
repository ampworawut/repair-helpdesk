# UI Redesign Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish the design-token foundation, build a library of reusable UI primitives, redesign the app shell, and redesign the dashboard — the first cycle of a multi-cycle UI redesign.

**Architecture:** CSS variables in `globals.css` (light + dark) feed Tailwind's existing token-mapping in `tailwind.config.ts`. New primitives in `components/ui/` consume token-derived utility classes (`bg-card`, `text-foreground`, etc.). The app shell and dashboard are rewritten to compose those primitives. The 80-line dark-mode override patch in `globals.css` is preserved this cycle (other pages still depend on it) and will be removed in a later cycle once every page migrates to tokens.

**Tech Stack:** Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS 3, `class-variance-authority` (cva, already a dependency), `lucide-react` (icons), `recharts` (charts, already a dependency), `next/font/google` (Noto Sans Thai already loaded; JetBrains Mono added).

## Global Constraints

- **No new runtime dependencies.** Use existing `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `recharts`, `@radix-ui/react-dialog`. Do NOT install shadcn/ui CLI or any new component library.
- **Token-only colors.** Every color in new/modified code uses a Tailwind token utility (`bg-card`, `text-muted-foreground`, `border-border`, etc.) or a `color-mix(in srgb, var(--token) N%, transparent)` for tinted backgrounds. No hardcoded hex in components.
- **Preserve the existing Tailwind token wiring.** `tailwind.config.ts` maps tokens via `hsl(var(--token))` — this stays. We only add new tokens (`--success`, `--warning`, `--sidebar*`, `--primary-hover`, `--destructive-foreground`) and a `fontFamily.mono` + `boxShadow` extension.
- **No test framework.** This codebase has no Jest/Vitest/Playwright. The verification cycle per task is `npx tsc --noEmit` + `npm run build` + visual smoke check against the corresponding mockup in `docs/mockups/`. Do NOT introduce a test framework — it's scope creep for a presentation-layer change.
- **Thai language preserved.** All user-facing strings stay Thai. Don't translate to English.
- **Existing behavior preserved.** Auth gate, realtime notifications, role-filtered nav, theme toggle, sign-out, keyboard shortcuts (`Cmd/Ctrl+K`, `n`) — all keep working.
- **Reference spec:** `docs/superpowers/specs/2026-07-26-ui-redesign-foundation.md`. Reference mockups: `docs/mockups/{dashboard-preview,shell-and-primitives,case-detail}.html`.

---

## File Structure

### Create (14 files)

```
lib/                            # utilities
  cva.ts                        # shared cva helper (cn + cva wrapper)

components/ui/                  # 12 primitives
  card.tsx                      # Card, CardHeader, CardTitle, CardDescription, CardContent
  button.tsx                    # Button (4 variants via cva)
  badge.tsx                     # Badge (5 variants via cva, optional dot)
  stat.tsx                      # Stat (compact stat-strip card)
  input.tsx                     # Input (with error state)
  textarea.tsx                  # Textarea (with error state)
  select.tsx                    # Select (styled native)
  label.tsx                     # Label
  table.tsx                     # Table, THead, TBody, TR, TH, TD
  empty-state.tsx               # EmptyState
  avatar.tsx                    # Avatar (initials fallback)
  icon-button.tsx               # IconButton (topbar tiles, with optional badge)
```

### Modify (5 files)

```
app/globals.css                 # extend token block with new vars; DO NOT delete dark-mode override patch
tailwind.config.ts              # add fontFamily.mono, boxShadow, success/warning/sidebar color mappings
app/layout.tsx                  # load JetBrains Mono; pass both font variables
components/layout/app-layout.tsx # full rewrite (sidebar + topbar + breadcrumbs host)
components/layout/breadcrumbs.tsx # restyle to tokens
app/page.tsx                    # full rewrite (work-queue-led dashboard)
```

### Touch lightly (2 files, restyle only — no logic change)

```
components/ui/confirm-modal.tsx # update hardcoded classes to tokens
components/ui/skeletons.tsx     # update hardcoded classes to tokens
```

---

## Task 1: Design tokens & Tailwind config

**Files:**
- Modify: `app/globals.css` (replace `:root` and `.dark` blocks; preserve the dark-mode override patch below them)
- Modify: `tailwind.config.ts` (extend `colors`, `fontFamily`, `boxShadow`)

**Interfaces:**
- Produces: CSS variables `--background`, `--foreground`, `--card`, `--card-foreground`, `--muted`, `--muted-foreground`, `--border`, `--input`, `--ring`, `--primary`, `--primary-foreground`, `--primary-hover`, `--destructive`, `--destructive-foreground`, `--success`, `--warning`, `--sidebar`, `--sidebar-foreground`, `--sidebar-accent`, `--sidebar-accent-foreground` — all in light (`:root`) and dark (`.dark`). Also `--radius` (already exists, value `0.75rem`). Tailwind utility classes `bg-{token}`, `text-{token}`, `border-{token}` then resolve via the existing `hsl(var(--token))` mapping.

- [ ] **Step 1: Replace the `:root` and `.dark` blocks in `app/globals.css`**

Replace the existing `@layer base { :root { … } .dark { … } }` block (currently lines 5–24) with the full token set from spec §4.1. Use HSL component format (space-separated, no `hsl()` wrapper) so the existing Tailwind mapping `hsl(var(--token))` continues to work. Add the new tokens not currently present: `--primary-hover`, `--destructive-foreground`, `--success`, `--warning`, `--sidebar`, `--sidebar-foreground`, `--sidebar-accent`, `--sidebar-accent-foreground`.

The exact values are in spec §4.1 — copy verbatim.

**CRITICAL:** Do NOT delete the dark-mode override block that follows (the `.dark .bg-white { … }` etc. lines, currently ~37–82). Other pages still depend on it. Leave it untouched.

- [ ] **Step 2: Extend `tailwind.config.ts`**

In `theme.extend`:
- Add to `colors`: `success: "hsl(var(--success))"`, `warning: "hsl(var(--warning))"`, `destructive-foreground: "hsl(var(--destructive-foreground))"`, `primary-hover: "hsl(var(--primary-hover))"`, and a `sidebar` group: `{ DEFAULT: "hsl(var(--sidebar))", foreground: "hsl(var(--sidebar-foreground))", accent: "hsl(var(--sidebar-accent))", "accent-foreground": "hsl(var(--sidebar-accent-foreground))" }`.
- Add `fontFamily.mono`: `['JetBrains Mono', 'ui-monospace', 'monospace']`.
- Add `boxShadow`: `{ sm: 'var(--shadow-sm)', md: 'var(--shadow-md)', lg: 'var(--shadow-lg)' }` and define those three CSS vars in `globals.css` `:root` and `.dark` (values from any of the mockups, e.g. light `--shadow-sm: 0 1px 2px 0 rgb(15 23 42 / 0.05)`).

- [ ] **Step 3: Typecheck and build**

Run: `npx tsc --noEmit`
Expected: PASS (no type errors — config changes are JS/JSON-shaped)

Run: `npm run build`
Expected: PASS

- [ ] **Step 4: Visual sanity check**

Open `docs/mockups/shell-and-primitives.html` in a browser — toggle light/dark. The mockup uses the exact token values; the live app's existing pages should still render unchanged (we only added tokens, didn't remove any).

- [ ] **Step 5: Commit**

```bash
git add app/globals.css tailwind.config.ts
git commit -m "feat(ui): add design tokens for redesign foundation"
```

---

## Task 2: Shared cva helper

**Files:**
- Create: `lib/cva.ts`

**Interfaces:**
- Consumes: `clsx` (existing dependency), `class-variance-authority` (existing dependency), `tailwind-merge` (existing) — already wrapped as `cn` in `lib/utils.ts`.
- Produces: a re-export pattern so primitives can `import { cva } from '@/lib/cva'` and get type-safe variant definitions. (This is a thin convenience — `cva` itself comes from the lib, but we standardize the import path and ensure `cn` is used for class merging.)

- [ ] **Step 1: Create `lib/cva.ts`**

```ts
export { cva, type VariantProps } from 'class-variance-authority'
export { cn } from '@/lib/utils'
```

This lets every primitive do `import { cva, cn, type VariantProps } from '@/lib/cva'` with one import.

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add lib/cva.ts
git commit -m "feat(ui): add shared cva/cn import helper"
```

---

## Task 3: Card primitive

**Files:**
- Create: `components/ui/card.tsx`

**Interfaces:**
- Produces: `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent` — all accept standard div props plus optional `className`.

- [ ] **Step 1: Write `components/ui/card.tsx`**

```tsx
import { cn } from '@/lib/cva'
import React from 'react'

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'rounded-lg border border-border bg-card text-card-foreground shadow-sm',
        className
      )}
      {...props}
    />
  )
}

export function CardHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('flex items-center justify-between gap-3 border-b border-border px-5 py-3.5', className)} {...props} />
}

export function CardTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn('text-sm font-semibold leading-none', className)} {...props} />
}

export function CardDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-xs text-muted-foreground', className)} {...props} />
}

export function CardContent({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-5', className)} {...props} />
}
```

- [ ] **Step 2: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add components/ui/card.tsx
git commit -m "feat(ui): add Card primitive"
```

---

## Task 4: Button primitive

**Files:**
- Create: `components/ui/button.tsx`

**Interfaces:**
- Produces: `Button` with props `{ variant?: 'primary' | 'default' | 'ghost' | 'danger'; size?: 'default' | 'sm'; loading?: boolean }` plus all native button props. `variant` defaults to `'default'`.

- [ ] **Step 1: Write `components/ui/button.tsx`**

```tsx
import { cva, cn, type VariantProps } from '@/lib/cva'
import { Slot } from '@radix-ui/react-slot'
import React from 'react'

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-[10px] font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground shadow-sm hover:bg-primary-hover',
        default: 'border border-border bg-background text-foreground hover:bg-muted',
        ghost: 'hover:bg-muted text-foreground',
        danger: 'bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90',
      },
      size: {
        default: 'h-9 px-3.5 text-[13px]',
        sm: 'h-8 px-2.5 text-xs',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  loading?: boolean
  /** When true, Button renders its single child instead of a <button>, merging classes. Use for <Button asChild><Link/></Button>. */
  asChild?: boolean
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, loading, disabled, asChild, children, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button'
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={disabled || loading}
        {...props}
      >
        {loading && (
          <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.4 0 0 5.4 0 12h4z" />
          </svg>
        )}
        {children}
      </Comp>
    )
  }
)
Button.displayName = 'Button'
```

Note: `asChild` uses `@radix-ui/react-slot` (already a dependency in `package.json`) so `<Button asChild><Link href="...">…</Link></Button>` renders as a single `<a>` with the Button's classes merged in. Required because the dashboard Task 14 wraps Links in Buttons.

- [ ] **Step 2: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add components/ui/button.tsx
git commit -m "feat(ui): add Button primitive"
```

---

## Task 5: Badge primitive

**Files:**
- Create: `components/ui/badge.tsx`

**Interfaces:**
- Produces: `Badge` with props `{ variant?: 'neutral' | 'info' | 'ok' | 'warning' | 'danger'; dot?: boolean }` plus native span props. Used everywhere a status pill appears (case status, SLA status, role labels).

- [ ] **Step 1: Write `components/ui/badge.tsx`**

```tsx
import { cva, cn, type VariantProps } from '@/lib/cva'
import React from 'react'

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium border border-transparent whitespace-nowrap',
  {
    variants: {
      variant: {
        neutral: 'bg-muted text-muted-foreground',
        info: 'bg-[color-mix(in_srgb,var(--primary)_12%,transparent)] text-primary',
        ok: 'bg-[color-mix(in_srgb,var(--success)_12%,transparent)] text-success',
        warning: 'bg-[color-mix(in_srgb,var(--warning)_16%,transparent)] text-warning',
        danger: 'bg-[color-mix(in_srgb,var(--destructive)_12%,transparent)] text-destructive',
      },
    },
    defaultVariants: { variant: 'neutral' },
  }
)

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {
  dot?: boolean
}

export function Badge({ className, variant, dot, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant }), className)} {...props}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  )
}
```

Note: Tailwind v3.4 supports arbitrary values with CSS `color-mix` via the bracket syntax. The underscores in `in_srgb` and `var(--primary)_12%` are Tailwind's space-in-arbitrary-value escape convention.

- [ ] **Step 2: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 3: Visual check**

Open `docs/mockups/shell-and-primitives.html`, scroll to the Badge section — that's the target look.

- [ ] **Step 4: Commit**

```bash
git add components/ui/badge.tsx
git commit -m "feat(ui): add Badge primitive"
```

---

## Task 6: Stat primitive

**Files:**
- Create: `components/ui/stat.tsx`

**Interfaces:**
- Produces: `Stat` with props `{ icon: React.ReactNode; value: React.ReactNode; label: string; tone?: 'blue' | 'amber' | 'rose' | 'slate' }`. Renders as a Card with a tinted icon tile + value + label. Used in the dashboard stat strip.

- [ ] **Step 1: Write `components/ui/stat.tsx`**

```tsx
import { cva, cn, type VariantProps } from '@/lib/cva'
import React from 'react'
import { Card } from './card'

const tileTones = cva('h-10 w-10 shrink-0 rounded-[10px] grid place-items-center text-lg', {
  variants: {
    tone: {
      blue:  'bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] text-primary',
      amber: 'bg-[color-mix(in_srgb,var(--warning)_16%,transparent)] text-warning',
      rose:  'bg-[color-mix(in_srgb,var(--destructive)_14%,transparent)] text-destructive',
      slate: 'bg-muted text-muted-foreground',
    },
  },
  defaultVariants: { tone: 'blue' },
})

export interface StatProps extends VariantProps<typeof tileTones> {
  icon: React.ReactNode
  value: React.ReactNode
  label: string
  className?: string
}

export function Stat({ icon, value, label, tone, className }: StatProps) {
  return (
    <Card className={cn('flex items-center gap-3.5 px-4 py-3.5', className)}>
      <div className={tileTones({ tone })}>{icon}</div>
      <div>
        <div className="text-2xl font-bold leading-tight">{value}</div>
        <div className="text-[13px] text-muted-foreground">{label}</div>
      </div>
    </Card>
  )
}
```

- [ ] **Step 2: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add components/ui/stat.tsx
git commit -m "feat(ui): add Stat primitive"
```

---

## Task 7: Form primitives (Input, Textarea, Select, Label)

**Files:**
- Create: `components/ui/input.tsx`
- Create: `components/ui/textarea.tsx`
- Create: `components/ui/select.tsx`
- Create: `components/ui/label.tsx`

**Interfaces:**
- Produces: `Input` (`{ error?: boolean }` + native input props), `Textarea` (same), `Select` (native select props), `Label` (`htmlFor` + children). All use the same focus-ring treatment: `focus-visible:ring-2 focus-visible:ring-ring` plus a `color-mix` box-shadow on focus.

- [ ] **Step 1: Write `components/ui/input.tsx`**

```tsx
import { cn } from '@/lib/cva'
import React from 'react'

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  error?: boolean
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, error, ...props }, ref) => (
    <input
      ref={ref}
      className={cn(
        'h-9 w-full rounded-[10px] border border-input bg-background px-3 text-[13px] text-foreground outline-none transition-colors',
        'placeholder:text-muted-foreground',
        'focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ring)_18%,transparent)]',
        error && 'border-destructive focus-visible:border-destructive focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--destructive)_18%,transparent)]',
        className
      )}
      {...props}
    />
  )
)
Input.displayName = 'Input'
```

- [ ] **Step 2: Write `components/ui/textarea.tsx`**

```tsx
import { cn } from '@/lib/cva'
import React from 'react'

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  error?: boolean
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ className, error, ...props }, ref) => (
    <textarea
      ref={ref}
      className={cn(
        'min-h-[80px] w-full resize-y rounded-[10px] border border-input bg-background px-3 py-2 text-[13px] text-foreground outline-none transition-colors',
        'placeholder:text-muted-foreground',
        'focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ring)_18%,transparent)]',
        error && 'border-destructive',
        className
      )}
      {...props}
    />
  )
)
Textarea.displayName = 'Textarea'
```

- [ ] **Step 3: Write `components/ui/select.tsx`**

```tsx
import { cn } from '@/lib/cva'
import React from 'react'

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(({ className, ...props }, ref) => (
  <select
    ref={ref}
    className={cn(
      'h-9 w-full rounded-[10px] border border-input bg-background px-3 text-[13px] text-foreground outline-none transition-colors',
      'focus-visible:border-ring focus-visible:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ring)_18%,transparent)]',
      className
    )}
    {...props}
  />
))
Select.displayName = 'Select'
```

- [ ] **Step 4: Write `components/ui/label.tsx`**

```tsx
import { cn } from '@/lib/cva'
import React from 'react'

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('text-xs font-medium text-foreground', className)} {...props} />
}
```

- [ ] **Step 5: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add components/ui/input.tsx components/ui/textarea.tsx components/ui/select.tsx components/ui/label.tsx
git commit -m "feat(ui): add form primitives (Input, Textarea, Select, Label)"
```

---

## Task 8: Table primitive

**Files:**
- Create: `components/ui/table.tsx`

**Interfaces:**
- Produces: `Table` (wrapper with overflow-x), `THead`, `TBody`, `TR`, `TH`, `TD`. TH has uppercase tracking on `bg-muted`; TR hover highlight. Used in the dashboard recent-cases section and (in later cycles) the cases list and admin pages.

- [ ] **Step 1: Write `components/ui/table.tsx`**

```tsx
import { cn } from '@/lib/cva'
import React from 'react'

export function Table({ className, ...props }: React.HTMLAttributes<HTMLTableElement>) {
  return (
    <div className="overflow-x-auto">
      <table className={cn('w-full border-collapse text-[13px]', className)} {...props} />
    </div>
  )
}

export function THead({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn('[&>tr]:bg-muted', className)} {...props} />
}

export function TBody({ className, ...props }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn('[&>tr]:hover:bg-muted', className)} {...props} />
}

export function TR({ className, ...props }: React.HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={cn('[&>td]:border-b [&>td]:border-border', className)} {...props} />
}

export function TH({ className, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        'px-4 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground',
        className
      )}
      {...props}
    />
  )
}

export function TD({ className, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn('px-4 py-3 align-middle', className)} {...props} />
}
```

Note: `[&>tr]` arbitrary variant targets direct-child rows so the hover/border styles apply consistently without per-row class repetition.

- [ ] **Step 2: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add components/ui/table.tsx
git commit -m "feat(ui): add Table primitive"
```

---

## Task 9: EmptyState, Avatar, IconButton

**Files:**
- Create: `components/ui/empty-state.tsx`
- Create: `components/ui/avatar.tsx`
- Create: `components/ui/icon-button.tsx`

**Interfaces:**
- Produces:
  - `EmptyState` with props `{ icon: React.ReactNode; title: string; description?: string; action?: React.ReactNode }`.
  - `Avatar` with props `{ name: string; src?: string; size?: 'sm' | 'md' | 'lg'; className?: string }`. Falls back to initials derived from `name`.
  - `IconButton` with props `{ label: string; badge?: React.ReactNode; children: React.ReactNode }` + native button props. 36×36 tile, for topbar use.

- [ ] **Step 1: Write `components/ui/empty-state.tsx`**

```tsx
import React from 'react'
import { cn } from '@/lib/cva'

export interface EmptyStateProps {
  icon: React.ReactNode
  title: string
  description?: string
  action?: React.ReactNode
  className?: string
}

export function EmptyState({ icon, title, description, action, className }: EmptyStateProps) {
  return (
    <div className={cn('px-5 py-10 text-center text-muted-foreground', className)}>
      <div className="mb-3 text-4xl">{icon}</div>
      <h4 className="mb-1 text-sm font-semibold text-foreground">{title}</h4>
      {description && <p className="mb-4 text-[13px]">{description}</p>}
      {action}
    </div>
  )
}
```

- [ ] **Step 2: Write `components/ui/avatar.tsx`**

```tsx
import { cva, cn, type VariantProps } from '@/lib/cva'
import React from 'react'

const avatarSizes = cva('grid place-items-center rounded-full font-semibold', {
  variants: {
    size: {
      sm: 'h-8 w-8 text-xs',
      md: 'h-9 w-9 text-[13px]',
      lg: 'h-12 w-12 text-base',
    },
  },
  defaultVariants: { size: 'md' },
})

export interface AvatarProps extends VariantProps<typeof avatarSizes> {
  name: string
  src?: string
  className?: string
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export function Avatar({ name, src, size, className }: AvatarProps) {
  if (src) {
    return (
      <img
        src={src}
        alt={name}
        className={cn(avatarSizes({ size }), 'object-cover', className)}
      />
    )
  }
  return (
    <div
      className={cn(avatarSizes({ size }), 'bg-primary text-primary-foreground', className)}
      aria-label={name}
    >
      {initials(name)}
    </div>
  )
}
```

- [ ] **Step 3: Write `components/ui/icon-button.tsx`**

```tsx
import { cn } from '@/lib/cva'
import React from 'react'

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  badge?: React.ReactNode
}

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  ({ className, label, badge, children, ...props }, ref) => (
    <button
      ref={ref}
      aria-label={label}
      title={label}
      className={cn(
        'relative grid h-9 w-9 place-items-center rounded-[10px] border border-border bg-background text-foreground transition-colors hover:bg-muted',
        className
      )}
      {...props}
    >
      {children}
      {badge}
    </button>
  )
)
IconButton.displayName = 'IconButton'
```

- [ ] **Step 4: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add components/ui/empty-state.tsx components/ui/avatar.tsx components/ui/icon-button.tsx
git commit -m "feat(ui): add EmptyState, Avatar, IconButton primitives"
```

---

## Task 10: Restyle existing primitives (confirm-modal, skeletons)

**Files:**
- Modify: `components/ui/confirm-modal.tsx` (replace hardcoded Tailwind color classes with token classes)
- Modify: `components/ui/skeletons.tsx` (same)

**Interfaces:** unchanged — these keep their existing props, only styling changes.

- [ ] **Step 1: Read both files to inventory the hardcoded classes**

Run: `cat components/ui/confirm-modal.tsx components/ui/skeletons.tsx`

Identify every `bg-white`, `text-gray-*`, `bg-gray-*`, `border-gray-*`, `text-red-*`, etc. Each maps to a token: `bg-white` → `bg-card`, `text-gray-900` → `text-foreground`, `text-gray-500` → `text-muted-foreground`, `bg-gray-50`/`bg-gray-100` → `bg-muted`, `border-gray-*` → `border-border`, `text-red-600` → `text-destructive`.

- [ ] **Step 2: Apply the replacements in both files**

Use the Edit tool with `replace_all: true` for each mapping. Do NOT change structure, props, or behavior — only class names.

- [ ] **Step 3: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 4: Visual check**

If you have the app running locally, trigger a confirm modal (e.g. click a destructive action in a case) — confirm it renders cleanly in both light and dark. The skeletons should render on any loading page.

- [ ] **Step 5: Commit**

```bash
git add components/ui/confirm-modal.tsx components/ui/skeletons.tsx
git commit -m "feat(ui): restyle confirm-modal and skeletons to design tokens"
```

---

## Task 11: Load JetBrains Mono font

**Files:**
- Modify: `app/layout.tsx`

**Interfaces:**
- Produces: `--font-jetbrains-mono` CSS variable on `<html>`, used by Tailwind's `font-mono` utility (configured in Task 1).

- [ ] **Step 1: Add JetBrains Mono to `app/layout.tsx`**

At the top of the file, alongside the existing `Noto_Sans_Thai` import, add:

```tsx
import { Noto_Sans_Thai, JetBrains_Mono } from 'next/font/google'

const notoSansThai = Noto_Sans_Thai({ /* existing config */ })
const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['500'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
})
```

On the `<html>` tag, add the mono variable alongside the existing one:

```tsx
<html lang="th" className={`${notoSansThai.variable} ${jetbrainsMono.variable}`}>
```

- [ ] **Step 2: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add app/layout.tsx
git commit -m "feat(ui): load JetBrains Mono for monospace text"
```

---

## Task 12: Restyle breadcrumbs

**Files:**
- Modify: `components/layout/breadcrumbs.tsx`

**Interfaces:** unchanged — same props, same logic (skip UUID segments). Only class names change.

- [ ] **Step 1: Read the current breadcrumbs**

Run: `cat components/layout/breadcrumbs.tsx`

- [ ] **Step 2: Apply the token restyle**

Replace hardcoded color classes:
- Container/link text `text-gray-*` → `text-muted-foreground`
- Current page (last segment) → `text-foreground font-medium`
- Separator `/` → wrap in a `<span className="opacity-50 mx-1.5">/</span>`

- [ ] **Step 3: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 4: Commit**

```bash
git add components/layout/breadcrumbs.tsx
git commit -m "feat(ui): restyle breadcrumbs to design tokens"
```

---

## Task 13: Rewrite app shell

**Files:**
- Modify: `components/layout/app-layout.tsx` (full rewrite — preserve all behavior)

**Interfaces:**
- Consumes: `Card`, `IconButton`, `Avatar`, `Badge` primitives; existing `useProfile`, `useTheme`, `NAV_ITEMS`, `ROLE_LABELS`, `cn`, `getInitials`; lucide icons.
- Produces: `AppLayout` default export (used by `app/layout.tsx`). Same auth gate, realtime notifications, role-filtered nav, theme toggle, sign-out behavior.

This is the largest task. The reference design is `docs/mockups/shell-and-primitives.html` — match its structure: 260px sidebar (drawer ≤900px), 60px sticky topbar with breadcrumbs + theme/notification/profile IconButtons, group headers in nav, count badges on items.

- [ ] **Step 1: Read the current `app-layout.tsx` to inventory behavior to preserve**

Run: `cat components/layout/app-layout.tsx`

Note everything that must keep working:
- Auth gate (`isAuthPage` check, redirect to `/login`, loading spinner).
- `ProfileProvider` wrapping.
- `useEffect` for realtime `notifications` channel + unread count.
- `visibleNav = NAV_ITEMS.filter(item => role && item.roles.includes(role))`.
- Expandable menu groups (`expandedMenus` state, `toggleExpand`).
- `handleSignOut`.
- Mobile sidebar drawer (`sidebarOpen` state, overlay, `lg:translate-x-0`).
- Breadcrumbs host.
- Theme toggle, notification bell with count ping.

- [ ] **Step 2: Write the new `app-layout.tsx`**

Replace the file. Structure:

```tsx
'use client'
import { useState, useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase'
import { UserProfile, UserRole, ROLE_LABELS } from '@/types'
import { NAV_ITEMS } from '@/lib/permissions'
import { cn } from '@/lib/cva'
import { ProfileProvider, useProfile } from '@/contexts/profile-context'
import { useTheme } from '@/contexts/theme-context'
import { Avatar } from '@/components/ui/avatar'
import { IconButton } from '@/components/ui/icon-button'
import Breadcrumbs from './breadcrumbs'
import {
  LayoutDashboard, ClipboardList, PlusCircle, Settings, Users, Building2,
  Monitor, MapPin, BarChart3, Menu, X, LogOut, ChevronDown, ChevronRight,
  Layers, FileText, Network, Clock, Calendar, Download, Sun, Moon, Mail,
  Bell, UserRound,
} from 'lucide-react'

const ICON_MAP: Record<string, React.ElementType> = {
  LayoutDashboard, ClipboardList, PlusCircle, Settings, Users, Building2,
  Monitor, MapPin, BarChart3, Layers, FileText, Network, Clock, Calendar,
  Download, Mail,
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  // ── Preserve the exact auth gate + profile load from the current file ──
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const pathname = usePathname()
  const router = useRouter()
  const supabase = createClient()
  const isAuthPage = pathname === '/login' || pathname.startsWith('/auth/callback')

  useEffect(() => {
    if (isAuthPage) return
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) return router.push('/login')
      supabase.from('user_profiles').select('*').eq('id', session.user.id).single()
        .then(({ data }) => { if (data) setProfile(data as UserProfile) })
    })
  }, [isAuthPage])

  if (isAuthPage) return <>{children}</>
  if (!profile) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    )
  }

  return (
    <ProfileProvider profile={profile} loading={false}>
      <AppShell>{children}</AppShell>
    </ProfileProvider>
  )
}

function AppShell({ children }: { children: React.ReactNode }) {
  const profile = useProfile().profile!
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const { theme, toggle: toggleTheme } = useTheme()
  const [expandedMenus, setExpandedMenus] = useState<Set<string>>(new Set())
  const [notifCount, setNotifCount] = useState(0)
  const pathname = usePathname()
  const router = useRouter()
  const supabase = createClient()
  const role = profile.role as UserRole | null
  const visibleNav = NAV_ITEMS.filter(item => role && item.roles.includes(role))

  // ── Realtime + unread count (preserve verbatim) ──
  useEffect(() => {
    const channel = supabase
      .channel('notifications')
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'notifications',
        filter: `user_id=eq.${profile.id}`,
      }, () => setNotifCount(c => c + 1))
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [profile.id])

  useEffect(() => {
    supabase.from('notifications').select('id', { count: 'exact', head: true })
      .eq('user_id', profile.id).eq('is_read', false)
      .then(({ count }) => setNotifCount(count || 0))
  }, [profile.id])

  function toggleExpand(key: string) {
    setExpandedMenus(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }

  async function handleSignOut() {
    await supabase.auth.signOut()
    router.push('/login')
  }

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      {/* Mobile drawer overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 bg-black/30 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Sidebar */}
      <aside className={cn(
        'fixed inset-y-0 left-0 z-50 flex w-[260px] flex-col border-r border-border bg-sidebar text-sidebar-foreground transition-transform lg:static lg:z-auto lg:translate-x-0',
        sidebarOpen ? 'translate-x-0' : '-translate-x-full'
      )}>
        {/* Brand */}
        <div className="flex items-center gap-3 border-b border-border px-5 py-[18px]">
          <div className="grid h-9 w-9 place-items-center rounded-[10px] bg-primary text-primary-foreground text-lg">🔧</div>
          <div>
            <div className="text-sm font-bold leading-tight">RepairDesk</div>
            <div className="text-[11px] text-muted-foreground">Repair Helpdesk</div>
          </div>
        </div>

        {/* Nav */}
        <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-3">
          {visibleNav.map(item => {
            const isActive = pathname === item.href
            const hasChildren = item.children && item.children.length > 0
            const isExpanded = expandedMenus.has(item.label)
            const Icon = ICON_MAP[item.icon]
            return (
              <div key={item.label}>
                <Link
                  href={hasChildren ? '#' : item.href}
                  onClick={(e) => {
                    if (hasChildren) { e.preventDefault(); toggleExpand(item.label) }
                    else setSidebarOpen(false)
                  }}
                  className={cn(
                    'flex items-center gap-3 rounded-[10px] px-3 py-2.5 text-[13px] transition-colors',
                    isActive
                      ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                      : 'text-sidebar-foreground hover:bg-muted'
                  )}
                >
                  {Icon && <Icon className="h-[18px] w-[18px] shrink-0 opacity-70" />}
                  <span className="flex-1">{item.label}</span>
                  {hasChildren && (
                    isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />
                  )}
                </Link>
                {hasChildren && isExpanded && (
                  <div className="mt-0.5 flex flex-col gap-0.5 pl-8">
                    {item.children!.map(child => {
                      const childActive = pathname === child.href
                      const ChildIcon = ICON_MAP[child.icon]
                      return (
                        <Link
                          key={child.href} href={child.href}
                          onClick={() => setSidebarOpen(false)}
                          className={cn(
                            'flex items-center gap-2 rounded-[10px] px-3 py-2 text-[13px] transition-colors',
                            childActive
                              ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground'
                              : 'text-muted-foreground hover:bg-muted'
                          )}
                        >
                          {ChildIcon && <ChildIcon className="h-4 w-4" />}
                          {child.label}
                        </Link>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </nav>

        {/* Footer */}
        <div className="flex items-center gap-2.5 border-t border-border p-3">
          <Avatar name={profile.display_name} size="md" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[13px] font-medium text-sidebar-foreground">{profile.display_name}</div>
            <div className="text-[11px] text-muted-foreground">{role && ROLE_LABELS[role]}</div>
          </div>
          <Link href="/profile" onClick={() => setSidebarOpen(false)}>
            <IconButton label="โปรไฟล์" className="h-8 w-8 border-0"><UserRound className="h-4 w-4" /></IconButton>
          </Link>
          <IconButton label="ออกจากระบบ" onClick={handleSignOut} className="h-8 w-8 border-0 text-destructive hover:bg-[color-mix(in_srgb,var(--destructive)_10%,transparent)]">
            <LogOut className="h-4 w-4" />
          </IconButton>
        </div>
      </aside>

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-border bg-background px-5">
          <IconButton label="เมนู" className="lg:hidden" onClick={() => setSidebarOpen(!sidebarOpen)}>
            {sidebarOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </IconButton>
          <Breadcrumbs />
          <div className="flex-1" />
          <IconButton label={theme === 'dark' ? 'สวิตช์ธีมสว่าง' : 'สวิตช์ธีมมืด'} onClick={toggleTheme}>
            {theme === 'dark' ? <Sun className="h-[18px] w-[18px] text-yellow-500" /> : <Moon className="h-[18px] w-[18px] text-muted-foreground" />}
          </IconButton>
          <Link href="/" className="relative">
            <IconButton label="การแจ้งเตือน">
              <Bell className="h-[18px] w-[18px] text-muted-foreground" />
              {notifCount > 0 && (
                <span className="absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-background bg-destructive px-1 text-[10px] font-semibold text-white">
                  {notifCount > 9 ? '9+' : notifCount}
                </span>
              )}
            </IconButton>
          </Link>
        </header>

        <main className="flex-1 overflow-auto p-4 lg:p-6">
          {children}
        </main>
      </div>
    </div>
  )
}
```

- [ ] **Step 3: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 4: Visual smoke test against the mockup**

Run the dev server: `npm run dev`. Open the app, log in. Compare the sidebar + topbar against `docs/mockups/shell-and-primitives.html`. Confirm:
- Brand block renders with primary logo tile.
- Nav items filter by role correctly.
- Active item has the `sidebar-accent` background.
- Theme toggle switches light/dark cleanly (no override-patch artifacts on the shell).
- Notification badge shows when there are unread notifications.
- Mobile drawer: resize browser ≤900px, hamburger appears, drawer toggles, overlay closes on click.
- Sign-out works.

- [ ] **Step 5: Commit**

```bash
git add components/layout/app-layout.tsx
git commit -m "feat(ui): redesign app shell with new primitives"
```

---

## Task 14: Rewrite dashboard

**Files:**
- Modify: `app/page.tsx` (full rewrite — preserve all data logic)

**Interfaces:**
- Consumes: `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `Button`, `Badge`, `Stat`, `Table`, `THead`, `TBody`, `TR`, `TH`, `TD`, `EmptyState`; existing data logic from current `app/page.tsx` (stat computation, `weeklyTrend()`, `categoryDist()`, recent-cases fetch); `recharts`.

This is the work-queue-led redesign per spec §7. Same data sources; new layout.

- [ ] **Step 1: Read current `app/page.tsx` (already known — preserve data logic)**

The current file is 196 lines. Preserve:
- `loadCases()` — the parallel `recentRes` (limit 20) + `allRes` (limit 200) fetches and the stat computation loop (`pending`/`slaWarn`/`breached`/`onHold`).
- `weeklyTrend()` and `categoryDist()` functions verbatim.
- The role check `profile?.role !== 'vendor_staff'` for the create-case button.

- [ ] **Step 2: Write the new `app/page.tsx`**

```tsx
'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase'
import { useProfile } from '@/contexts/profile-context'
import { RepairCase, STATUS_LABELS, STATUS_COLORS, type CaseStatus } from '@/types'
import { cn, timeAgo } from '@/lib/utils'
import { getMainLabel, type CaseMainCategory } from '@/lib/categories'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Stat } from '@/components/ui/stat'
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table'
import { EmptyState } from '@/components/ui/empty-state'
import { PlusCircle, FolderOpen, AlertTriangle, CircleAlert, PauseCircle } from 'lucide-react'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts'

const DONUT_COLORS = ['hsl(var(--primary))', 'hsl(var(--success))', 'hsl(var(--warning))', '#8b5cf6', 'hsl(var(--muted-foreground))']

export default function DashboardPage() {
  const [recent, setRecent] = useState<RepairCase[]>([])
  const [allCases, setAllCases] = useState<RepairCase[]>([])
  const { profile } = useProfile()
  const [counts, setCounts] = useState({ total: 0, pending: 0, slaWarning: 0, breached: 0, onHold: 0 })
  const supabase = createClient()

  useEffect(() => { loadCases() }, [])

  async function loadCases() {
    const [recentRes, allRes] = await Promise.all([
      supabase.from('repair_cases').select('*, asset:assets(asset_code, model)').order('created_at', { ascending: false }).limit(20),
      supabase.from('repair_cases').select('*, asset:assets(asset_code, model)').order('created_at', { ascending: false }).limit(200),
    ])
    const recentData = (recentRes.data as unknown as RepairCase[]) || []
    const allData = (allRes.data as unknown as RepairCase[]) || []
    setRecent(recentData)
    setAllCases(allData)

    const now = new Date()
    let pending = 0, slaWarn = 0, breached = 0, onHold = 0
    allData.forEach(c => {
      if (c.status === 'cancelled') return
      if (['pending', 'responded', 'in_progress', 'on_hold'].includes(c.status)) pending++
      if (c.status === 'on_hold') onHold++
      if (c.sla_response_dl && c.status === 'pending') {
        const diff = new Date(c.sla_response_dl).getTime() - now.getTime()
        if (diff <= 0) breached++
        else if (diff < 3600000) slaWarn++
      }
      if (c.sla_onsite_dl && ['responded', 'in_progress'].includes(c.status)) {
        if (new Date(c.sla_onsite_dl).getTime() - now.getTime() <= 0) breached++
      }
    })
    setCounts({ total: allData.filter(c => c.status !== 'cancelled').length, pending, slaWarning: slaWarn, breached, onHold })
  }

  function weeklyTrend() {
    const map: Record<string, { created: number; closed: number }> = {}
    const now = new Date()
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now); d.setDate(d.getDate() - i)
      const key = d.toLocaleDateString('th-TH', { weekday: 'short' })
      map[key] = { created: 0, closed: 0 }
    }
    allCases.forEach(c => {
      if (c.status === 'cancelled') return
      const createdKey = new Date(c.created_at).toLocaleDateString('th-TH', { weekday: 'short' })
      if (map[createdKey]) map[createdKey].created++
      if (c.closed_at) {
        const closedKey = new Date(c.closed_at).toLocaleDateString('th-TH', { weekday: 'short' })
        if (map[closedKey]) map[closedKey].closed++
      }
    })
    return Object.entries(map).map(([day, v]) => ({ day, ...v }))
  }

  function categoryDist() {
    const map: Record<string, number> = {}
    allCases.forEach(c => {
      if (c.status === 'cancelled') return
      const label = getMainLabel((c as any).category as CaseMainCategory || 'other')
      map[label] = (map[label] || 0) + 1
    })
    return Object.entries(map).map(([name, count]) => ({ name, count }))
  }

  // Work queue: non-terminal cases sorted by SLA severity.
  const queue = allCases
    .filter(c => !['closed', 'cancelled'].includes(c.status))
    .sort((a, b) => slaSeverity(b) - slaSeverity(a))
    .slice(0, 8)

  function slaSeverity(c: RepairCase): number {
    const now = Date.now()
    if (c.sla_response_dl && c.status === 'pending' && now > new Date(c.sla_response_dl).getTime()) return 3
    if (c.sla_onsite_dl && ['responded', 'in_progress'].includes(c.status) && now > new Date(c.sla_onsite_dl).getTime()) return 3
    if (c.sla_response_dl && c.status === 'pending' && now > new Date(c.sla_response_dl).getTime() - 3600000) return 2
    return c.status === 'pending' ? 1 : 0
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold leading-tight">แดชบอร์ด</h1>
          <p className="text-[13px] text-muted-foreground">สวัสดี, {profile?.display_name || '...'}</p>
        </div>
        {profile?.role !== 'vendor_staff' && (
          <Button variant="primary" asChild>
            <Link href="/cases/new"><PlusCircle className="h-4 w-4" /> แจ้งซ่อมใหม่</Link>
          </Button>
        )}
      </div>

      {/* Stat strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={<FolderOpen className="h-5 w-5" />} value={counts.pending} label="เปิดอยู่" tone="blue" />
        <Stat icon={<AlertTriangle className="h-5 w-5" />} value={counts.slaWarning} label="ใกล้เกินกำหนด" tone="amber" />
        <Stat icon={<CircleAlert className="h-5 w-5" />} value={counts.breached} label="เกินกำหนด" tone="rose" />
        <Stat icon={<PauseCircle className="h-5 w-5" />} value={counts.onHold} label="พักการดำเนินการ" tone="slate" />
      </div>

      {/* Work queue (lead) */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>รายการที่ต้องดำเนินการ</CardTitle>
            <CardDescription>เรียงตามความเร่งด่วนของ SLA</CardDescription>
          </div>
          <Button variant="ghost" size="sm" asChild>
            <Link href="/cases">ดูทั้งหมด →</Link>
          </Button>
        </CardHeader>
        {queue.length === 0 ? (
          <EmptyState icon="📭" title="ไม่มีเคสที่ต้องดำเนินการ" description="เมื่อมีเคสเข้ามา จะปรากฏที่นี่" />
        ) : (
          <div className="divide-y divide-border">
            {queue.map(c => {
              const sev = slaSeverity(c)
              return (
                <Link
                  key={c.id} href={`/cases/${c.id}`}
                  className="flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-muted"
                >
                  <span className={cn(
                    'h-2.5 w-2.5 shrink-0 rounded-full',
                    sev >= 3 ? 'bg-destructive' : sev === 2 ? 'bg-warning' : 'bg-muted-foreground/50'
                  )} />
                  <span className="w-[120px] shrink-0 font-mono text-[13px] text-muted-foreground">{c.case_no}</span>
                  <span className="flex-1 truncate text-[14px] font-medium">{c.title}</span>
                  <span className="hidden w-[110px] shrink-0 text-[13px] text-muted-foreground md:block">{getMainLabel((c as any).category as CaseMainCategory || 'other')}</span>
                  <span className="hidden w-[90px] shrink-0 text-right text-[13px] text-muted-foreground md:block">{timeAgo(c.created_at)}</span>
                  <div className="w-[140px] shrink-0 text-right">
                    {sev >= 3 ? <Badge variant="danger">เกินกำหนด</Badge>
                      : sev === 2 ? <Badge variant="warning">ใกล้หมด</Badge>
                      : <Badge variant="neutral">{STATUS_LABELS[c.status as CaseStatus]}</Badge>}
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </Card>

      {/* Charts row */}
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>แนวโน้มรายสัปดาห์</CardTitle>
              <CardDescription>จำนวนเคสเปิด/ปิด 7 วันล่าสุด</CardDescription>
            </div>
          </CardHeader>
          <div className="p-5">
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={weeklyTrend()}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} />
                <YAxis tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} />
                <Tooltip contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 12 }} />
                <Bar dataKey="created" name="เปิดใหม่" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                <Bar dataKey="closed" name="ปิดแล้ว" fill="hsl(var(--success))" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>การกระจายตามหมวดหมู่</CardTitle>
              <CardDescription>เคสเปิดอยู่ทั้งหมด {counts.pending} รายการ</CardDescription>
            </div>
          </CardHeader>
          <div className="flex items-center gap-6 p-5">
            <ResponsiveContainer width={140} height={140}>
              <PieChart>
                <Pie data={categoryDist()} dataKey="count" nameKey="name" cx="50%" cy="50%" innerRadius={36} outerRadius={70} paddingAngle={2}>
                  {categoryDist().map((_, i) => <Cell key={i} fill={DONUT_COLORS[i % DONUT_COLORS.length]} />)}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div className="flex-1 space-y-1.5 text-[13px]">
              {categoryDist().map((cat, i) => (
                <div key={cat.name} className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-sm" style={{ background: DONUT_COLORS[i % DONUT_COLORS.length] }} />
                  <span>{cat.name}</span>
                  <span className="ml-auto tabular-nums text-muted-foreground">{cat.count}</span>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>
    </div>
  )
}
```

- [ ] **Step 3: Typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 4: Visual smoke test against the mockup**

Run `npm run dev`. Compare against `docs/mockups/dashboard-preview.html`. Confirm:
- Stat strip renders 4 Stat cards; responsive 4→2→1 columns.
- Work queue shows prioritized cases (breached first); click navigates to case detail.
- Charts render with token-themed colors.
- Empty state shows when no active cases.
- Light/dark toggle works across the whole page.
- Resize through 1024/980/640 breakpoints — layout restacks correctly.

- [ ] **Step 5: Commit**

```bash
git add app/page.tsx
git commit -m "feat(ui): redesign dashboard as work-queue-led layout"
```

---

## Task 15: Final verification

- [ ] **Step 1: Full typecheck and build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS

- [ ] **Step 2: Cross-page smoke test**

Run `npm run dev`. Visit every page type and confirm:
- Dashboard (`/`) — redesigned, renders correctly.
- Login (`/login`) — unchanged (Cycle 5).
- Cases list (`/cases`) — unchanged shell wraps old content (Cycle 2 redesigns this). Theme toggle works.
- Case detail (`/cases/[id]`) — unchanged (Cycle 2). Theme toggle works.
- Admin pages (`/admin/*`) — unchanged (Cycle 3). Theme toggle works.
- Profile (`/profile`) — unchanged (Cycle 5).

The key check: **dark mode still works on the unchanged pages** because the override block in `globals.css` is still in place. If dark mode breaks on an old page, the override block was accidentally modified — restore it.

- [ ] **Step 3: Keyboard shortcuts**

Press `Cmd/Ctrl+K` — should route to `/cases`. Press `n` — should route to `/cases/new`. Both still work after the shell rewrite.

- [ ] **Step 4: Mobile drawer**

Resize browser to ≤900px:
- Sidebar becomes a drawer triggered by hamburger.
- Overlay closes drawer on click.
- Dashboard stat strip → 2 cols → 1 col as you shrink further.
- Work queue hides category + time columns on narrow widths.

- [ ] **Step 5: Commit (if any fixes were needed)**

If steps 2–4 surfaced issues, fix and commit. Otherwise no commit needed — the foundation cycle is complete.

---

## Notes for the Implementer

- **The dark-mode override block in `globals.css` is intentionally preserved.** Do not delete it. It will be removed in the final cleanup cycle once every page has migrated to tokens. (See spec §11.)
- **Existing pages keep working.** Their hardcoded colors still resolve because the override block is intact. The new tokens coexist with the old approach.
- **No test framework is introduced.** Verification is `tsc --noEmit` + `next build` + visual smoke tests against the mockups. If you find yourself wanting to add Jest, don't — that's a separate decision and scope.
