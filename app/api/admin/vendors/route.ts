import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { db } from '@/db/client'
import { vendors } from '@/db/schema'
import { eq } from 'drizzle-orm'
import type { VendorType } from '@/types'

export async function POST(req: NextRequest) {
  try {
    const [session, errRes] = await requireAdmin()
    if (errRes) return errRes

    const body = await req.json()
    const [row] = await db.insert(vendors).values({
      name: body.name,
      code: body.code || null,
      contact: body.contact || null,
      email: body.email || null,
      phone: body.phone || null,
      groupId: body.group_id || null,
      vendorType: (body.vendor_type as VendorType) || 'company',
    }).returning()

    return NextResponse.json({ ok: true, vendor: row })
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

    // Map snake_case fields from the client to camelCase columns.
    const values: Record<string, unknown> = { updatedAt: new Date() }
    if (updates.name !== undefined) values.name = updates.name
    if (updates.contact !== undefined) values.contact = updates.contact
    if (updates.email !== undefined) values.email = updates.email
    if (updates.phone !== undefined) values.phone = updates.phone
    if (updates.code !== undefined) values.code = updates.code
    if (updates.is_active !== undefined) values.isActive = updates.is_active
    if (updates.group_id !== undefined) values.groupId = updates.group_id || null
    if (updates.vendor_type !== undefined) values.vendorType = updates.vendor_type

    await db.update(vendors).set(values).where(eq(vendors.id, id))
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}
