import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { db } from '@/db/client'
import { ticketTemplates } from '@/db/schema'
import { eq } from 'drizzle-orm'

export async function POST(req: NextRequest) {
  try {
    const [session, errRes] = await requireAdmin()
    if (errRes) return errRes

    const body = await req.json()
    const [row] = await db.insert(ticketTemplates).values({
      name: body.name,
      title: body.title_template,
      description: body.description_template || null,
      priority: body.priority || null,
      category: body.category || null,
      isActive: body.is_active ?? true,
      createdBy: session.user.id,
    }).returning()

    return NextResponse.json({ ok: true, template: row })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}

export async function PUT(req: NextRequest) {
  try {
    const [_session, errRes] = await requireAdmin()
    if (errRes) return errRes

    const body = await req.json()
    const { id, ...updates } = body

    const values: Record<string, unknown> = { updatedAt: new Date() }
    if (updates.name !== undefined) values.name = updates.name
    if (updates.title_template !== undefined) values.title = updates.title_template
    if (updates.description_template !== undefined) values.description = updates.description_template || null
    if (updates.priority !== undefined) values.priority = updates.priority
    if (updates.category !== undefined) values.category = updates.category
    if (updates.is_active !== undefined) values.isActive = updates.is_active

    await db.update(ticketTemplates).set(values).where(eq(ticketTemplates.id, id))
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}
