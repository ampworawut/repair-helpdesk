import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/db/client'
import { repairCases, assets, vendors, userProfiles, caseAttachments, caseActivityLog } from '@/db/schema'
import { getCurrentUser, getCurrentUserId } from '@/lib/auth'
import { eq, and, gte, lte, inArray, desc } from 'drizzle-orm'
import type { RepairCase } from '@/types'

// GET /api/cases — list cases with optional filters. Mirrors the old client
// supabase.from('repair_cases').select(...).eq(...) chain. Returns cases
// enriched with asset/vendor/created_by_profile so the table UI is unchanged.
export async function GET(req: NextRequest) {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const status = searchParams.get('status')
  const priority = searchParams.get('priority')
  const dateFrom = searchParams.get('dateFrom')
  const dateTo = searchParams.get('dateTo')
  const limit = Math.min(Number(searchParams.get('limit') || '200'), 500)

  const conditions = []
  if (status && status !== 'all') conditions.push(eq(repairCases.status, status))
  if (priority && priority !== 'all') conditions.push(eq(repairCases.priority, priority))
  if (dateFrom) conditions.push(gte(repairCases.createdAt, new Date(dateFrom)))
  if (dateTo) conditions.push(lte(repairCases.createdAt, new Date(dateTo + 'T23:59:59')))

  const rows = conditions.length > 0
    ? await db.select().from(repairCases)
        .where(and(...conditions))
        .orderBy(desc(repairCases.createdAt)).limit(limit)
    : await db.select().from(repairCases)
        .orderBy(desc(repairCases.createdAt)).limit(limit)

  const cases = rows.map((r) => ({
    id: r.id,
    case_no: r.caseNo,
    asset_id: r.assetId,
    title: r.title,
    description: r.description,
    priority: (r.priority as RepairCase['priority']) ?? 'low',
    status: (r.status as RepairCase['status']) ?? 'pending',
    confirmation_status: (r.confirmationStatus as RepairCase['confirmation_status']) ?? 'pending',
    category: (r.category as RepairCase['category']) ?? null,
    sub_category: r.subCategory ?? null,
    service_location: r.serviceLocation,
    created_by: r.createdBy,
    assigned_to: r.assignedTo,
    responded_at: r.respondedAt ? r.respondedAt.toISOString() : null,
    onsite_at: r.onsiteAt ? r.onsiteAt.toISOString() : null,
    resolved_at: r.resolvedAt ? r.resolvedAt.toISOString() : null,
    closed_at: r.closedAt ? r.closedAt.toISOString() : null,
    closed_by: r.closedBy,
    sla_response_dl: r.slaResponseDl ? r.slaResponseDl.toISOString() : null,
    sla_onsite_dl: r.slaOnsiteDl ? r.slaOnsiteDl.toISOString() : null,
    sla_paused_total_seconds: r.slaPausedTotalSeconds ?? 0,
    sla_paused_at: r.slaPausedAt ? r.slaPausedAt.toISOString() : null,
    escalation_level: r.escalationLevel ?? 0,
    batch_id: r.batchId,
    owner_change_reason: r.ownerChangeReason,
    created_at: r.createdAt ? r.createdAt.toISOString() : null,
    updated_at: r.updatedAt ? r.updatedAt.toISOString() : null,
  })) as unknown as (RepairCase & { sub_category?: string | null })[]

  // Enrich with asset / vendor / created_by_profile.
  const assetIds = [...new Set(cases.map((c) => c.asset_id).filter(Boolean))] as string[]
  const userIds = [...new Set(cases.map((c) => c.created_by).filter(Boolean))] as string[]

  const [assetRows, profileRows] = await Promise.all([
    assetIds.length > 0
      ? db.select({ id: assets.id, asset_code: assets.assetCode, model: assets.model, vendor_id: assets.vendorId })
          .from(assets).where(inArray(assets.id, assetIds))
      : Promise.resolve([]),
    userIds.length > 0
      ? db.select({ id: userProfiles.id, display_name: userProfiles.displayName })
          .from(userProfiles).where(inArray(userProfiles.id, userIds))
      : Promise.resolve([]),
  ])

  const vendorIds = [...new Set(assetRows.map((a) => a.vendor_id).filter(Boolean))] as string[]
  const vendorRows = vendorIds.length > 0
    ? await db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(inArray(vendors.id, vendorIds))
    : []

  const assetMap = new Map(assetRows.map((a) => [a.id, a]))
  const vendorMap = new Map(vendorRows.map((v) => [v.id, v]))
  const profileMap = new Map(profileRows.map((p) => [p.id, p]))

  for (const a of assetRows) {
    ;(a as any).vendor = vendorMap.get(a.vendor_id!) || null
  }
  for (const c of cases) {
    const asset = c.asset_id ? assetMap.get(c.asset_id) || null : null
    ;(c as any).asset = asset
    ;(c as any).created_by_profile = c.created_by ? profileMap.get(c.created_by) || null : null
  }

  return NextResponse.json({ cases, vendorStaff: [] })
}

// POST /api/cases — create a single case (replaces the new-case supabase insert
// chain). Handles activity log, record_case_event outbox enqueue, and asset
// status update in one server-side call.
export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: {
    asset_id?: string | null
    title?: string
    description?: string | null
    priority?: string
    category?: string | null
    sub_category?: string | null
    service_location?: string | null
    attachments?: { file_path: string; file_name: string; file_size: number }[]
  }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }

  if (!body.title || !body.title.trim()) {
    return NextResponse.json({ error: 'Title is required' }, { status: 400 })
  }

  const { recordCaseEvent, withUserCtx, findOpenCaseForAsset } = await import('@/db/index')
  const { eq: eq2 } = await import('drizzle-orm')

  // Reject if the asset already has an open case.
  if (body.asset_id) {
    const existing = await findOpenCaseForAsset(body.asset_id)
    if (existing) {
      return NextResponse.json(
        { error: 'asset_has_open_case', case_no: existing.case_no },
        { status: 409 },
      )
    }
  }

  return withUserCtx(userId, async (tx) => {
    const [row] = await tx.insert(repairCases).values({
      assetId: body.asset_id ?? null,
      title: body.title!.trim(),
      description: body.description ?? null,
      priority: body.priority ?? 'low',
      category: body.category ?? null,
      subCategory: body.sub_category ?? null,
      serviceLocation: body.service_location ?? null,
      createdBy: userId,
    }).returning({ id: repairCases.id, caseNo: repairCases.caseNo })

    if (!row) throw new Error('Failed to create case')
    const caseId = row.id

    await tx.insert(caseActivityLog).values({
      caseId,
      userId,
      action: 'create_case',
      metadata: { content: 'สร้างเคส' },
    })

    for (const att of body.attachments ?? []) {
      await tx.insert(caseAttachments).values({
        caseId,
        filePath: att.file_path,
        fileName: att.file_name,
        fileSize: att.file_size,
        uploadedBy: userId,
      })
    }

    if (body.asset_id) {
      await tx.update(assets).set({ status: 'under_repair' }).where(eq2(assets.id, body.asset_id))
    }

    return { id: caseId, case_no: row.caseNo }
  }).then(async (result) => {
    // Enqueue notifications outside the transactional mutation so a dispatch
    // failure never rolls back the case insert.
    try { await recordCaseEvent(result.id, 'case_created', userId, null) } catch (e) { console.error('[cases POST] recordCaseEvent:', e) }
    return NextResponse.json(result, { status: 201 })
  }).catch((err) => {
    console.error('[cases POST] error:', err)
    return NextResponse.json({ error: 'Failed to create case' }, { status: 500 })
  })
}
