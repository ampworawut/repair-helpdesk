import { NextResponse } from 'next/server'
import { db } from '@/db/client'
import { repairCases } from '@/db/schema'
import { desc } from 'drizzle-orm'
import { getCurrentUser } from '@/lib/auth'
import type { RepairCase } from '@/types'

// GET /api/dashboard — recent cases for the dashboard work queue + charts.
export async function GET() {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const rows = await db.select().from(repairCases)
    .orderBy(desc(repairCases.createdAt)).limit(200)

  const cases = rows.map((r) => ({
    id: r.id, case_no: r.caseNo, asset_id: r.assetId, title: r.title,
    description: r.description,
    priority: (r.priority as RepairCase['priority']) ?? 'low',
    status: (r.status as RepairCase['status']) ?? 'pending',
    category: (r.category as RepairCase['category']) ?? null,
    sub_category: r.subCategory ?? null,
    service_location: r.serviceLocation,
    created_by: r.createdBy, assigned_to: r.assignedTo,
    responded_at: r.respondedAt ? r.respondedAt.toISOString() : null,
    onsite_at: r.onsiteAt ? r.onsiteAt.toISOString() : null,
    resolved_at: r.resolvedAt ? r.resolvedAt.toISOString() : null,
    closed_at: r.closedAt ? r.closedAt.toISOString() : null,
    sla_response_dl: r.slaResponseDl ? r.slaResponseDl.toISOString() : null,
    sla_onsite_dl: r.slaOnsiteDl ? r.slaOnsiteDl.toISOString() : null,
    created_at: r.createdAt ? r.createdAt.toISOString() : null,
  })) as unknown as RepairCase[]

  return NextResponse.json({ cases })
}
