import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { db } from '@/db/client'
import { assets } from '@/db/schema'
import { eq } from 'drizzle-orm'

export async function PUT(req: NextRequest) {
  try {
    const [_session, errRes] = await requireAdmin()
    if (errRes) return errRes

    const body = await req.json()
    const { id, ...updates } = body

    const values: Record<string, unknown> = { updatedAt: new Date() }
    if (updates.model !== undefined) values.model = updates.model
    if (updates.serial_number !== undefined) values.serialNumber = updates.serial_number
    if (updates.vendor_id !== undefined) values.vendorId = updates.vendor_id || null
    if (updates.location !== undefined) values.location = updates.location
    if (updates.assigned_to !== undefined) values.assignedTo = updates.assigned_to
    if (updates.status !== undefined) values.status = updates.status
    if (updates.description !== undefined) values.description = updates.description

    await db.update(assets).set(values).where(eq(assets.id, id))
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}
