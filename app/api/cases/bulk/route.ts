import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getProfileByUserId, bulkUpdateCases } from '@/db/index'

// POST /api/cases/bulk
// Body: { ids: string[], status: string }
// Admin/supervisor only. Delegates to the bulk_update_cases SECURITY DEFINER
// RPC (migration 023) which validates each row's transition individually and
// returns per-row skip reasons. The state-machine trigger (021) auto-audits
// each successful transition.
const VALID_STATUSES = new Set([
  'pending', 'responded', 'in_progress', 'on_hold', 'resolved', 'closed', 'cancelled',
])
const MAX_IDS = 200
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || !['admin', 'supervisor'].includes(profile.role)) {
    return NextResponse.json({ error: 'Admin or supervisor only' }, { status: 403 })
  }

  let body: { ids?: unknown; status?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const rawIds = Array.isArray(body.ids) ? body.ids : []
  const status = typeof body.status === 'string' ? body.status : ''

  if (!VALID_STATUSES.has(status)) {
    return NextResponse.json({ error: 'Invalid status' }, { status: 400 })
  }

  const ids = rawIds.filter((id): id is string =>
    typeof id === 'string' && UUID_RE.test(id)
  )

  if (ids.length === 0) {
    return NextResponse.json({ error: 'No valid case ids' }, { status: 400 })
  }
  if (ids.length > MAX_IDS) {
    return NextResponse.json(
      { error: `Too many ids (max ${MAX_IDS})` },
      { status: 413 }
    )
  }

  let row
  try {
    row = await bulkUpdateCases(ids, status)
  } catch (error: any) {
    console.error('[cases/bulk] RPC error:', error?.message || error)
    const code = (error as { code?: string }).code
    if (code === 'insufficient_privilege') {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    return NextResponse.json({ error: 'Bulk update failed' }, { status: 500 })
  }

  const skippedIds: string[] = row?.skipped_ids ?? []
  const skippedReasons: string[] = row?.skipped_reasons ?? []
  const skipped = skippedIds.map((id, i) => ({
    id,
    reason: skippedReasons[i] ?? 'unknown',
  }))

  return NextResponse.json({
    updatedCount: row?.updated_count ?? 0,
    skipped,
  })
}
