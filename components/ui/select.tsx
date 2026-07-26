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
