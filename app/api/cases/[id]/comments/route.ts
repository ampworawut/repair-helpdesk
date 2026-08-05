import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/db/client'
import { ticketComments, userProfiles } from '@/db/schema'
import { eq } from 'drizzle-orm'
import { getCurrentUserId } from '@/lib/auth'

// POST /api/cases/[id]/comments — add a comment (optionally internal).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getCurrentUserId()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  let body: { content?: string; is_internal?: boolean }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 }) }

  if (!body.content || !body.content.trim()) {
    return NextResponse.json({ error: 'Content required' }, { status: 400 })
  }

  const [row] = await db.insert(ticketComments).values({
    caseId: id,
    authorId: userId,
    content: body.content.trim(),
    isInternal: body.is_internal ?? false,
  }).returning()

  const authorRows = await db.select({ id: userProfiles.id, display_name: userProfiles.displayName })
    .from(userProfiles).where(eq(userProfiles.id, userId)).limit(1)

  return NextResponse.json({
    id: row!.id,
    case_id: row!.caseId,
    author_id: row!.authorId,
    content: row!.content,
    is_internal: row!.isInternal ?? false,
    created_at: row!.createdAt ? row!.createdAt.toISOString() : null,
    updated_at: row!.updatedAt ? row!.updatedAt.toISOString() : null,
    parent_id: null,
    author: authorRows[0] || null,
  }, { status: 201 })
}
