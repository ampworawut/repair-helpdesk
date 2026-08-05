import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getProfileByUserId, getCaseByCaseNo, mergeCases } from '@/db/index'

// POST /api/cases/merge
// Body: { sourceId: UUID, targetCaseNo: string (e.g. "REP-26-0001") }
// Admin/supervisor only. Delegates the destructive work to the merge_cases
// SECURITY DEFINER RPC (migration 022) so it runs in a single transaction and
// bypasses the missing UPDATE policies on case_attachments / case_activity_log.
export async function POST(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || !['admin', 'supervisor'].includes(profile.role)) {
    return NextResponse.json({ error: 'Admin or supervisor only' }, { status: 403 })
  }

  let body: { sourceId?: unknown; targetCaseNo?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const sourceId = typeof body.sourceId === 'string' ? body.sourceId : ''
  const targetCaseNo = typeof body.targetCaseNo === 'string'
    ? body.targetCaseNo.trim().toUpperCase()
    : ''

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  if (!UUID_RE.test(sourceId)) {
    return NextResponse.json({ error: 'Invalid sourceId' }, { status: 400 })
  }
  if (!targetCaseNo) {
    return NextResponse.json({ error: 'Missing targetCaseNo' }, { status: 400 })
  }

  // Resolve target case_no -> id (service role so we don't depend on caller's
  // case RLS to see the target).
  let targetCase
  try {
    targetCase = await getCaseByCaseNo(targetCaseNo)
  } catch (err: any) {
    console.error('[cases/merge] target lookup error:', err?.message || err)
    return NextResponse.json({ error: 'Target lookup failed' }, { status: 500 })
  }
  if (!targetCase) {
    return NextResponse.json({ error: `ไม่พบเคสเป้าหมาย ${targetCaseNo}` }, { status: 404 })
  }

  let result
  try {
    result = await mergeCases(sourceId, targetCase.id)
  } catch (error: any) {
    console.error('[cases/merge] RPC error:', error?.message || error)
    // Map common DB errors to sensible HTTP statuses.
    const code = (error as { code?: string }).code
    if (code === 'insufficient_privilege') {
      return NextResponse.json({ error: error.message }, { status: 403 })
    }
    if (code === 'check_violation') {
      return NextResponse.json({ error: error.message }, { status: 409 })
    }
    return NextResponse.json({ error: 'Merge failed' }, { status: 500 })
  }

  // RPC returns a single row.
  return NextResponse.json(result ?? { ok: false, message: 'No result from RPC' })
}
