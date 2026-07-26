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
