import { cva, cn, type VariantProps } from '@/lib/cva'
import React from 'react'
import { Card } from './card'

const tileTones = cva('grid h-10 w-10 shrink-0 place-items-center rounded-[10px] text-lg', {
  variants: {
    tone: {
      blue: 'bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] text-primary',
      amber: 'bg-[color-mix(in_srgb,var(--warning)_16%,transparent)] text-warning',
      rose: 'bg-[color-mix(in_srgb,var(--destructive)_14%,transparent)] text-destructive',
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
