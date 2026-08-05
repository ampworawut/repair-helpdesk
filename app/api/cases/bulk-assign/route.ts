import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/db/client'
import { repairCases, caseActivityLog } from '@/db/schema'
import { inArray } from 'drizzle-orm'
import { getCurrentUserId, getCurrentUser } from '@/lib/auth'
import { withUserCtx } from '@/db/index'

// POST /api/cases/bulk-assign — assign a technician to many cases at once.
// Admin/supervisor only. Writes one technician_assigned audit row per case so
// the bulk action is visible in the activity trail (mirrors single-case path).
export async function POST(req: NextRequest) {
  const userId = await getCurrentUserId()
  const profile = await getCurrentUser()
  if (!userId || !profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (profile.role !== 'admin' && profile.role !== 'supervisor') {
    return NextResponse.json({ error: 'Admin or supervisor only' }, { status: 403 })
  }

  let body: { ids?: string[]; assigned_to?: string }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }

  const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === 'string') : []
  const assignedTo = typeof body.assigned_to === 'string' ? body.assigned_to : ''
  if (ids.length === 0) return NextResponse.json({ error: 'No case ids' }, { status: 400 })
  if (!assignedTo) return NextResponse.json({ error: 'Missing assigned_to' }, { status: 400 })

  return withUserCtx(userId, async (tx) => {
    await tx.update(repairCases).set({ assignedTo }).where(inArray(repairCases.id, ids))
    await tx.insert(caseActivityLog).values(
      ids.map((caseId) => ({
        caseId,
        userId,
        action: 'technician_assigned',
        newValue: assignedTo,
        metadata: { assigned_to: assignedTo, bulk: true },
      })),
    )
    return { updated: ids.length }
  }).then((r) => NextResponse.json(r)).catch((err) => {
    console.error('[bulk-assign] error:', err)
    return NextResponse.json({ error: 'Bulk assign failed' }, { status: 500 })
  })
}
