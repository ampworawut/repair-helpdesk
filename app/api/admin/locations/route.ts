import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { db } from '@/db/client'
import { locations } from '@/db/schema'
import { eq } from 'drizzle-orm'

export async function POST(req: NextRequest) {
  try {
    const [_session, errRes] = await requireAdmin()
    if (errRes) return errRes

    const body = await req.json()
    await db.insert(locations).values({
      name: body.name,
      building: body.building || null,
      floor: body.floor || null,
      sortOrder: body.sort_order ?? 0,
    })
    return NextResponse.json({ ok: true })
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
    if (updates.building !== undefined) values.building = updates.building
    if (updates.floor !== undefined) values.floor = updates.floor
    if (updates.is_active !== undefined) values.isActive = updates.is_active
    if (updates.sort_order !== undefined) values.sortOrder = updates.sort_order

    await db.update(locations).set(values).where(eq(locations.id, id))
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const [_session, errRes] = await requireAdmin()
    if (errRes) return errRes

    const { id } = await req.json()
    await db.delete(locations).where(eq(locations.id, id))
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}
