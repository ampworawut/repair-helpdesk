import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { db } from '@/db/client'
import { userProfiles } from '@/db/schema'
import { eq } from 'drizzle-orm'

export async function PUT(req: NextRequest) {
  try {
    const [_session, errRes] = await requireAdmin()
    if (errRes) return errRes

    const body = await req.json()
    const { id, ...updates } = body

    const values: Record<string, unknown> = { updatedAt: new Date() }
    if (updates.display_name !== undefined) values.displayName = updates.display_name
    if (updates.role !== undefined) values.role = updates.role
    if (updates.vendor_id !== undefined) values.vendorId = updates.vendor_id || null
    if (updates.vendor_group_id !== undefined) values.vendorGroupId = updates.vendor_group_id || null
    if (updates.is_active !== undefined) values.isActive = updates.is_active

    await db.update(userProfiles).set(values).where(eq(userProfiles.id, id))
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}
