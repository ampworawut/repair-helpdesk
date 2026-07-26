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
      // eslint-disable-next-line @next/next/no-img-element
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
