import { cva, cn, type VariantProps } from '@/lib/cva'
import React from 'react'

const badgeVariants = cva(
  'inline-flex items-center gap-1.5 rounded-full border border-transparent px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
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
