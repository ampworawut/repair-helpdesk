import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/db/client'
import { lineWebhookLogs } from '@/db/schema'
import { eq, desc } from 'drizzle-orm'
import { getCurrentUser } from '@/lib/auth'

// GET /api/line/detected-groups — recent unprocessed webhook logs that carry a
// group_id. Used by the listener's polling loop (replaces the realtime channel).
export async function GET() {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rows = await db.select().from(lineWebhookLogs)
    .where(eq(lineWebhookLogs.processed, false))
    .orderBy(desc(lineWebhookLogs.receivedAt))
    .limit(10)

  const groups = rows
    .filter((r) => r.groupId)
    .map((r) => ({
      id: r.id,
      group_id: r.groupId,
      received_at: r.receivedAt ? r.receivedAt.toISOString() : null,
    }))

  return NextResponse.json({ groups })
}

// POST /api/line/detected-groups — mark webhook logs as processed.
// Body: { ids: string[] } | { all_unprocessed: true }
export async function POST(req: NextRequest) {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: { ids?: string[]; all_unprocessed?: boolean }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }

  if (body.all_unprocessed) {
    const rows = await db.select({ id: lineWebhookLogs.id }).from(lineWebhookLogs)
      .where(eq(lineWebhookLogs.processed, false))
    if (rows.length > 0) {
      await db.update(lineWebhookLogs).set({ processed: true })
        .where(eq(lineWebhookLogs.processed, false))
    }
    return NextResponse.json({ updated: rows.length })
  }

  const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === 'string') : []
  if (ids.length > 0) {
    for (const id of ids) {
      await db.update(lineWebhookLogs).set({ processed: true }).where(eq(lineWebhookLogs.id, id))
    }
  }
  return NextResponse.json({ updated: ids.length })
}
