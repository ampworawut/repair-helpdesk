import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/db/client'
import { assets, vendors, repairCases } from '@/db/schema'
import { eq, desc } from 'drizzle-orm'
import { getCurrentUser } from '@/lib/auth'

// GET /api/assets/[id] — asset detail + repair-case history.
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { id } = await params
  const assetRows = await db.select().from(assets).where(eq(assets.id, id)).limit(1)
  const a = assetRows[0]
  if (!a) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  let vendor: { name: string } | null = null
  if (a.vendorId) {
    const v = await db.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, a.vendorId)).limit(1)
    vendor = v[0] || null
  }

  const caseRows = await db.select().from(repairCases)
    .where(eq(repairCases.assetId, id))
    .orderBy(desc(repairCases.createdAt))

  const cases = caseRows.map((c) => ({
    id: c.id, case_no: c.caseNo, title: c.title,
    status: c.status, priority: c.priority ?? 'low',
    category: c.category ?? null,
    created_at: c.createdAt ? c.createdAt.toISOString() : null,
    closed_at: c.closedAt ? c.closedAt.toISOString() : null,
  }))

  return NextResponse.json({
    asset: {
      id: a.id, asset_code: a.assetCode, serial_number: a.serialNumber, model: a.model,
      location: a.location, status: a.status, vendor_id: a.vendorId,
      vendor,
    },
    cases,
  })
}
