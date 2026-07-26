export function CardSkeleton() {
  return <div className="animate-pulse rounded-lg border border-border bg-card p-5">
    <div className="flex items-center gap-4">
      <div className="h-12 w-12 rounded-[10px] bg-muted" />
      <div className="flex-1 space-y-2">
        <div className="h-5 w-16 rounded bg-muted" />
        <div className="h-4 w-24 rounded bg-muted/70" />
      </div>
    </div>
  </div>
}

export function TableSkeleton({ rows = 5, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div className="animate-pulse overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex gap-4 border-b border-border bg-muted px-5 py-3">
        {Array.from({ length: cols }).map((_, i) => (
          <div key={i} className="h-4 w-20 rounded bg-muted-foreground/30" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex gap-4 border-b border-border px-5 py-3.5 last:border-0">
          {Array.from({ length: cols }).map((_, c) => (
            <div key={c} className="h-4 rounded bg-muted" style={{ width: `${60 + Math.random() * 80}px` }} />
          ))}
        </div>
      ))}
    </div>
  )
}

export function DetailSkeleton() {
  return (
    <div className="mx-auto max-w-5xl animate-pulse space-y-5">
      <div className="flex items-center gap-3">
        <div className="h-10 w-10 rounded-[10px] bg-muted" />
        <div className="space-y-2">
          <div className="h-6 w-48 rounded bg-muted" />
          <div className="h-4 w-32 rounded bg-muted/70" />
        </div>
      </div>
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-4">
          <div className="h-48 rounded-lg border border-border bg-card p-5" />
          <div className="h-64 rounded-lg border border-border bg-card p-5" />
        </div>
        <div className="space-y-4 lg:col-span-2">
          <div className="h-96 rounded-lg border border-border bg-card p-5" />
        </div>
      </div>
    </div>
  )
}
