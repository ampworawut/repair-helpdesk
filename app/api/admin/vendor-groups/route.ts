import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { db } from '@/db/client'
import { vendorGroups, vendors } from '@/db/schema'
import { eq } from 'drizzle-orm'
import type { VendorType } from '@/types'

export async function POST(req: NextRequest) {
  try {
    const [session, errRes] = await requireAdmin()
    if (errRes) return errRes

    const body = await req.json()
    const action = body.action || 'create'

    if (action === 'create') {
      const [row] = await db.insert(vendorGroups).values({
        name: body.name,
        description: body.description || null,
        lineNotifyConfig: body.line_notify_config ?? null,
        lineGroupId: body.line_group_id || null,
      }).returning()

      return NextResponse.json({ ok: true, group: row })
    }

    if (action === 'delete') {
      // Unassign all vendors in this group, then delete the group.
      await db.update(vendors).set({ groupId: null }).where(eq(vendors.groupId, body.id))
      await db.delete(vendorGroups).where(eq(vendorGroups.id, body.id))
      return NextResponse.json({ ok: true })
    }

    if (action === 'assign_vendor') {
      await db.update(vendors)
        .set({ groupId: body.group_id || null, updatedAt: new Date() })
        .where(eq(vendors.id, body.vendor_id))
      return NextResponse.json({ ok: true })
    }

    if (action === 'update_vendor_type') {
      await db.update(vendors)
        .set({ vendorType: body.vendor_type as VendorType, updatedAt: new Date() })
        .where(eq(vendors.id, body.vendor_id))
      return NextResponse.json({ ok: true })
    }

    if (action === 'update_config') {
      await db.update(vendorGroups).set({
        lineNotifyConfig: body.line_notify_config,
        lineGroupId: body.line_group_id ?? null,
      }).where(eq(vendorGroups.id, body.id))
      return NextResponse.json({ ok: true })
    }

    if (action === 'update_line_group_id') {
      await db.update(vendorGroups).set({
        lineGroupId: body.line_group_id || null,
      }).where(eq(vendorGroups.id, body.id))
      return NextResponse.json({ ok: true })
    }

    return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}
