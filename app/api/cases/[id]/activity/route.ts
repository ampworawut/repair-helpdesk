import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/db/client'
import { caseActivityLog, caseAttachments, userProfiles } from '@/db/schema'
import { eq, inArray } from 'drizzle-orm'
import { getCurrentUserId } from '@/lib/auth'
import { withUserCtx, recordCaseEvent, getProfileByUserId } from '@/db/index'

// GET /api/cases/[id]/activity — poll the activity log (replaces realtime).
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const profile = await getProfileByUserId((await getCurrentUserId()) ?? '')
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const rows = await db.select().from(caseActivityLog)
    .where(eq(caseActivityLog.caseId, id))
    .orderBy(caseActivityLog.createdAt)

  const userIds = [...new Set(rows.map((r) => r.userId).filter(Boolean))] as string[]
  const users = userIds.length > 0
    ? await db.select({ id: userProfiles.id, display_name: userProfiles.displayName })
        .from(userProfiles).where(inArray(userProfiles.id, userIds))
    : []
  const userMap = new Map(users.map((u) => [u.id, u]))
  const activities = rows.map((r) => ({
    id: r.id, case_id: r.caseId ?? '', user_id: r.userId ?? null,
    action: r.action, old_value: r.oldValue ?? null, new_value: r.newValue ?? null,
    metadata: (r.metadata as Record<string, unknown>) ?? null,
    created_at: r.createdAt ? r.createdAt.toISOString() : null,
    user_profile: r.userId ? userMap.get(r.userId) || null : null,
  }))
  return NextResponse.json({ activities })
}

// POST /api/cases/[id]/activity — add an update (comment-style activity) plus
// optional attachments. The attachments are uploaded out-of-band by the client
// via /api/upload; this endpoint only stores the returned S3 keys.
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  let body: { content?: string; attachments?: { file_path: string; file_name: string; file_size: number }[] }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }

  return withUserCtx(userId, async (tx) => {
    const [act] = await tx.insert(caseActivityLog).values({
      caseId: id,
      userId,
      action: 'comment',
      metadata: { content: (body.content || '').trim() || 'แนบรูปภาพ' },
    }).returning({ id: caseActivityLog.id })

    for (const att of body.attachments ?? []) {
      await tx.insert(caseAttachments).values({
        caseId: id,
        filePath: att.file_path,
        fileName: att.file_name,
        fileSize: att.file_size,
        uploadedBy: userId,
        activityId: act!.id,
      })
    }
    return { activity_id: act!.id }
  }).then(async (result) => {
    try { await recordCaseEvent(id, 'new_attachment', userId, null) } catch (e) { console.error('[activity] recordCaseEvent:', e) }
    return NextResponse.json(result, { status: 201 })
  }).catch((err) => {
    console.error('[activity POST] error:', err)
    return NextResponse.json({ error: 'Failed to add activity' }, { status: 500 })
  })
}
