'use client'

import * as Dialog from '@radix-ui/react-dialog'
import { AlertTriangle, X } from 'lucide-react'
import { cn } from '@/lib/utils'

interface ConfirmModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  message: string
  confirmLabel?: string
  variant?: 'danger' | 'default'
  onConfirm: () => void
}

export default function ConfirmModal({
  open,
  onOpenChange,
  title,
  message,
  confirmLabel = 'ยืนยัน',
  variant = 'default',
  onConfirm,
}: ConfirmModalProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-full max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg bg-card p-6 text-card-foreground shadow-lg">
          <div className="flex items-start gap-4">
            <div
              className={cn(
                'flex h-10 w-10 shrink-0 items-center justify-center rounded-full',
                variant === 'danger'
                  ? 'bg-[color-mix(in_srgb,var(--destructive)_14%,transparent)]'
                  : 'bg-[color-mix(in_srgb,var(--primary)_14%,transparent)]'
              )}
            >
              <AlertTriangle
                className={cn('h-5 w-5', variant === 'danger' ? 'text-destructive' : 'text-primary')}
              />
            </div>
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-lg font-semibold text-foreground">
                {title}
              </Dialog.Title>
              <Dialog.Description className="mt-2 whitespace-pre-line text-sm text-muted-foreground">
                {message}
              </Dialog.Description>
            </div>
            <Dialog.Close className="shrink-0 rounded p-1 text-muted-foreground transition hover:text-foreground">
              <X className="h-5 w-5" />
            </Dialog.Close>
          </div>

          <div className="mt-6 flex justify-end gap-3">
            <Dialog.Close asChild>
              <button className="rounded-[10px] border border-border bg-background px-6 py-2.5 text-sm font-medium transition hover:bg-muted">
                ยกเลิก
              </button>
            </Dialog.Close>
            <button
              onClick={() => {
                onConfirm()
                onOpenChange(false)
              }}
              className={cn(
                'rounded-[10px] px-6 py-2.5 text-sm font-medium text-primary-foreground transition',
                variant === 'danger'
                  ? 'bg-destructive hover:bg-destructive/90'
                  : 'bg-primary hover:bg-primary-hover'
              )}
            >
              {confirmLabel}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
