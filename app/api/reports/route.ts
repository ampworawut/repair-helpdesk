import { NextResponse } from 'next/server'
import { db } from '@/db/client'
import { repairCases, assets, lineWebhookLogs } from '@/db/schema'
import { desc, inArray } from 'drizzle-orm'
import { getCurrentUser } from '@/lib/auth'
import type { RepairCase } from '@/types'

// GET /api/reports — cases (with asset vendor_id) + recent LINE webhook logs,
// for the reports page charts.
export async function GET() {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rows = await db.select().from(repairCases)
    .orderBy(desc(repairCases.createdAt)).limit(500)

  const assetIds = [...new Set(rows.map((r) => r.assetId).filter(Boolean))] as string[]
  const assetRows = assetIds.length > 0
    ? await db.select({ id: assets.id, asset_code: assets.assetCode, vendor_id: assets.vendorId })
        .from(assets).where(inArray(assets.id, assetIds))
    : []
  const assetMap = new Map(assetRows.map((a) => [a.id, a]))

  const cases = rows.map((r) => ({
    id: r.id, case_no: r.caseNo, asset_id: r.assetId, title: r.title,
    priority: (r.priority as RepairCase['priority']) ?? 'low',
    status: (r.status as RepairCase['status']) ?? 'pending',
    category: (r.category as RepairCase['category']) ?? null,
    responded_at: r.respondedAt ? r.respondedAt.toISOString() : null,
    resolved_at: r.resolvedAt ? r.resolvedAt.toISOString() : null,
    closed_at: r.closedAt ? r.closedAt.toISOString() : null,
    sla_response_dl: r.slaResponseDl ? r.slaResponseDl.toISOString() : null,
    created_at: r.createdAt ? r.createdAt.toISOString() : null,
    asset: r.assetId ? assetMap.get(r.assetId) || null : null,
  })) as unknown as (RepairCase & { asset?: any })[]

  const lineRows = await db.select().from(lineWebhookLogs)
    .orderBy(desc(lineWebhookLogs.receivedAt)).limit(1000)
  const lineMessages = lineRows.map((l) => ({
    id: l.id,
    event_type: l.eventType,
    group_id: l.groupId,
    user_id: l.userId,
    message_type: l.messageType,
    message_text: l.messageText,
    received_at: l.receivedAt ? l.receivedAt.toISOString() : null,
  }))

  return NextResponse.json({ cases, lineMessages })
}
