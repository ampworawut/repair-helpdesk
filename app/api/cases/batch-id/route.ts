import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/db/client'
import { repairCases } from '@/db/schema'
import { inArray } from 'drizzle-orm'
import { getCurrentUser } from '@/lib/auth'

// POST /api/cases/batch-id — stamp a batch_id onto a set of cases created via
// the batch-create flow. Admin/supervisor only.
export async function POST(req: NextRequest) {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (profile.role !== 'admin' && profile.role !== 'supervisor') {
    return NextResponse.json({ error: 'Admin or supervisor only' }, { status: 403 })
  }

  let body: { ids?: string[]; batch_id?: string }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }

  const ids = Array.isArray(body.ids) ? body.ids.filter((id) => typeof id === 'string') : []
  const batchId = typeof body.batch_id === 'string' ? body.batch_id : ''
  if (ids.length === 0 || !batchId) {
    return NextResponse.json({ error: 'ids and batch_id required' }, { status: 400 })
  }

  await db.update(repairCases).set({ batchId }).where(inArray(repairCases.id, ids))
  return NextResponse.json({ updated: ids.length })
}
