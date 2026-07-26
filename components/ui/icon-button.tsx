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
