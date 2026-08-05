import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/db/client'
import {
  repairCases, assets, vendors, vendorGroups, userProfiles,
  caseAttachments, caseActivityLog, ticketComments,
} from '@/db/schema'
import { eq, inArray, asc } from 'drizzle-orm'
import { getCurrentUser, getCurrentUserId } from '@/lib/auth'
import {
  recordCaseEvent, withUserCtx, listActiveVendorStaff,
} from '@/db/index'
import type { RepairCase, CaseStatus } from '@/types'

function toISO(v: Date | string | null | undefined) {
  if (v == null) return null
  return typeof v === 'string' ? v : v.toISOString()
}

// GET /api/cases/[id] — full case detail. Replaces the ~8 supabase queries in
// the client page. Returns case, asset, vendor, vendorGroup, related profiles,
// attachments, activities (+user profiles), comments (+authors), and the
// vendor-staff list eligible for assignment.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const rows = await db.select().from(repairCases).where(eq(repairCases.id, id)).limit(1)
  const row = rows[0]
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const rc = {
    id: row.id,
    case_no: row.caseNo,
    asset_id: row.assetId,
    title: row.title,
    description: row.description,
    priority: (row.priority as RepairCase['priority']) ?? 'low',
    status: (row.status as CaseStatus) ?? 'pending',
    confirmation_status: (row.confirmationStatus as RepairCase['confirmation_status']) ?? 'pending',
    category: (row.category as RepairCase['category']) ?? null,
    sub_category: row.subCategory ?? null,
    service_location: row.serviceLocation,
    created_by: row.createdBy,
    assigned_to: row.assignedTo,
    responded_at: toISO(row.respondedAt),
    onsite_at: toISO(row.onsiteAt),
    resolved_at: toISO(row.resolvedAt),
    closed_at: toISO(row.closedAt),
    closed_by: row.closedBy,
    sla_response_dl: toISO(row.slaResponseDl),
    sla_onsite_dl: toISO(row.slaOnsiteDl),
    sla_paused_total_seconds: row.slaPausedTotalSeconds ?? 0,
    sla_paused_at: toISO(row.slaPausedAt),
    escalation_level: row.escalationLevel ?? 0,
    batch_id: row.batchId,
    owner_change_reason: row.ownerChangeReason,
    created_at: row.createdAt ? toISO(row.createdAt) : null,
    updated_at: row.updatedAt ? toISO(row.updatedAt) : null,
  } as any

  let asset: any = null
  let vendor: any = null
  let vendorGroup: { id: string; name: string } | null = null

  if (rc.asset_id) {
    const assetRows = await db.select().from(assets).where(eq(assets.id, rc.asset_id)).limit(1)
    if (assetRows[0]) {
      const a = assetRows[0]
      asset = {
        id: a.id, asset_code: a.assetCode, serial_number: a.serialNumber, model: a.model,
        vendor_id: a.vendorId, location: a.location, status: a.status, is_active: a.isActive ?? true,
      }
      if (a.vendorId) {
        const vRows = await db.select().from(vendors).where(eq(vendors.id, a.vendorId)).limit(1)
        if (vRows[0]) {
          vendor = {
            id: vRows[0].id, name: vRows[0].name, group_id: vRows[0].groupId,
          }
          if (vRows[0].groupId) {
            const gRows = await db.select().from(vendorGroups).where(eq(vendorGroups.id, vRows[0].groupId)).limit(1)
            if (gRows[0]) vendorGroup = { id: gRows[0].id, name: gRows[0].name }
          }
        }
      }
    }
  }

  // Related user profiles (creator, assignee, closed_by).
  const profileIds = [rc.created_by, rc.assigned_to, rc.closed_by].filter(Boolean) as string[]
  let created_by_profile: any = null
  let assigned_to_profile: any = null
  let closed_by_profile: any = null
  if (profileIds.length > 0) {
    const profs = await db.select().from(userProfiles).where(inArray(userProfiles.id, profileIds))
    const m = new Map(profs.map((p) => [p.id, p]))
    created_by_profile = rc.created_by ? m.get(rc.created_by) || null : null
    assigned_to_profile = rc.assigned_to ? m.get(rc.assigned_to) || null : null
    closed_by_profile = rc.closed_by ? m.get(rc.closed_by) || null : null
  }
  ;(rc as any).created_by_profile = created_by_profile
  ;(rc as any).assigned_to_profile = assigned_to_profile
  ;(rc as any).closed_by_profile = closed_by_profile

  // Attachments.
  const attRows = await db.select().from(caseAttachments)
    .where(eq(caseAttachments.caseId, id)).orderBy(asc(caseAttachments.createdAt))
  const attachments = attRows.map((a) => ({
    id: a.id, case_id: a.caseId ?? '', file_path: a.filePath, file_name: a.fileName,
    file_size: a.fileSize ?? null, uploaded_by: a.uploadedBy ?? null,
    activity_id: (a as any).activityId ?? null,
    created_at: a.createdAt ? toISO(a.createdAt) : null,
  }))

  // Activities + their user profiles.
  const actRows = await db.select().from(caseActivityLog)
    .where(eq(caseActivityLog.caseId, id)).orderBy(asc(caseActivityLog.createdAt))
  const actUserIds = [...new Set(actRows.map((a) => a.userId).filter(Boolean))] as string[]
  const actUsers = actUserIds.length > 0
    ? await db.select({ id: userProfiles.id, display_name: userProfiles.displayName })
        .from(userProfiles).where(inArray(userProfiles.id, actUserIds))
    : []
  const actUserMap = new Map(actUsers.map((u) => [u.id, u]))
  const activities = actRows.map((a) => ({
    id: a.id, case_id: a.caseId ?? '', user_id: a.userId ?? null,
    action: a.action, old_value: a.oldValue ?? null, new_value: a.newValue ?? null,
    metadata: (a.metadata as Record<string, unknown>) ?? null,
    created_at: a.createdAt ? toISO(a.createdAt) : null,
    user_profile: a.userId ? actUserMap.get(a.userId) || null : null,
  }))

  // Comments + authors.
  const cmtRows = await db.select().from(ticketComments)
    .where(eq(ticketComments.caseId, id)).orderBy(asc(ticketComments.createdAt))
  const authorIds = [...new Set(cmtRows.map((c) => c.authorId).filter(Boolean))] as string[]
  const authors = authorIds.length > 0
    ? await db.select({ id: userProfiles.id, display_name: userProfiles.displayName })
        .from(userProfiles).where(inArray(userProfiles.id, authorIds))
    : []
  const authorMap = new Map(authors.map((a) => [a.id, a]))
  const comments = cmtRows.map((c) => ({
    id: c.id, case_id: c.caseId, author_id: c.authorId, content: c.content,
    is_internal: c.isInternal ?? false,
    created_at: c.createdAt ? toISO(c.createdAt) : null,
    updated_at: c.updatedAt ? toISO(c.updatedAt) : null,
    parent_id: null,
    author: authorMap.get(c.authorId) || null,
  }))

  // Vendor staff eligible for assignment.
  let vendorStaff: any[] = []
  if (vendorGroup?.id) {
    vendorStaff = await listActiveVendorStaff(vendorGroup.id, null)
  } else if (vendor?.id) {
    vendorStaff = await listActiveVendorStaff(null, vendor.id)
  }

  return NextResponse.json({
    profile, case: rc, asset, vendor, vendorGroup,
    attachments, activities, comments, vendorStaff,
  })
}

// PATCH /api/cases/[id] — update case fields (status, assign, category,
// confirm, SLA pause/resume). The state-machine trigger auto-audits status
// changes; this route inserts the explicit audit rows (technician_assigned,
// category_change, confirmation) and enqueues notifications via record_case_event.
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  let body: Record<string, any>
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }

  const updates: Record<string, any> = {}
  for (const key of [
    'status', 'assigned_to', 'category', 'sub_category', 'confirmation_status',
    'responded_at', 'onsite_at', 'resolved_at', 'closed_at', 'closed_by',
  ]) {
    if (key in body) updates[key] = body[key]
  }

  return withUserCtx(userId, async (tx) => {
    const setObj: Record<string, any> = {}
    if (updates.status !== undefined) setObj.status = updates.status
    if (updates.assigned_to !== undefined) setObj.assignedTo = updates.assigned_to
    if (updates.category !== undefined) setObj.category = updates.category
    if (updates.sub_category !== undefined) setObj.subCategory = updates.sub_category
    if (updates.confirmation_status !== undefined) setObj.confirmationStatus = updates.confirmation_status
    if (updates.responded_at !== undefined) setObj.respondedAt = updates.responded_at ? new Date(updates.responded_at) : null
    if (updates.onsite_at !== undefined) setObj.onsiteAt = updates.onsite_at ? new Date(updates.onsite_at) : null
    if (updates.resolved_at !== undefined) setObj.resolvedAt = updates.resolved_at ? new Date(updates.resolved_at) : null
    if (updates.closed_at !== undefined) setObj.closedAt = updates.closed_at ? new Date(updates.closed_at) : null
    if (updates.closed_by !== undefined) setObj.closedBy = updates.closed_by

    if (Object.keys(setObj).length > 0) {
      await tx.update(repairCases).set(setObj).where(eq(repairCases.id, id))
    }

    // Optional explicit audit row (e.g. technician_assigned, category_change, confirmation).
    if (body.activity) {
      await tx.insert(caseActivityLog).values({
        caseId: id,
        userId,
        action: body.activity.action,
        oldValue: body.activity.old_value ?? null,
        newValue: body.activity.new_value ?? null,
        metadata: body.activity.metadata ?? null,
      })
    }

    // Optional status-change comment (auto-inserted by the UI on transitions).
    if (body.comment) {
      await tx.insert(ticketComments).values({
        caseId: id,
        authorId: userId,
        content: body.comment.content,
        isInternal: body.comment.is_internal ?? false,
      })
    }

    return { ok: true }
  }).then(async (result) => {
    // Enqueue notifications outside the tx.
    if (body.event) {
      try { await recordCaseEvent(id, body.event, userId, body.event_metadata ?? null) } catch (e) { console.error('[cases PATCH] recordCaseEvent:', e) }
    }
    return NextResponse.json(result)
  }).catch((err) => {
    console.error('[cases PATCH] error:', err)
    return NextResponse.json({ error: 'Update failed' }, { status: 500 })
  })
}
