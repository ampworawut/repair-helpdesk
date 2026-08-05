import { NextRequest, NextResponse } from 'next/server'
import { db } from '@/db/client'
import { assets, vendors } from '@/db/schema'
import { eq, ilike, or, asc, inArray, and, type SQL } from 'drizzle-orm'
import { getCurrentUser } from '@/lib/auth'

// GET /api/assets?active=true — list active assets (for batch create).
// GET /api/assets?q=...&in_use=1 — search assets by code/model/serial.
export async function GET(req: NextRequest) {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { searchParams } = new URL(req.url)
  const q = searchParams.get('q') || ''
  const activeOnly = searchParams.get('active') === 'true'
  const inUseOnly = searchParams.get('in_use') === 'true'

  const conditions = []
  if (activeOnly) conditions.push(eq(assets.isActive, true))
  if (inUseOnly) conditions.push(eq(assets.status, 'in_use'))
  if (q.trim()) {
    conditions.push(
      or(
        ilike(assets.assetCode, `%${q}%`),
        ilike(assets.model, `%${q}%`),
        ilike(assets.serialNumber, `%${q}%`),
      )!,
    )
  }

  const where = conditions.length === 0 ? undefined
    : conditions.length === 1 ? conditions[0]
    : and(...(conditions as SQL[]))
  const query = db.select().from(assets)
  const rows = where
    ? await query.where(where).orderBy(asc(assets.assetCode)).limit(50)
    : await query.orderBy(asc(assets.assetCode)).limit(50)

  // Enrich with vendor name (the autocomplete shows vendor.name).
  const vendorIds = [...new Set(rows.map((a) => a.vendorId).filter(Boolean))] as string[]
  const vendorRows = vendorIds.length > 0
    ? await db.select({ id: vendors.id, name: vendors.name }).from(vendors).where(inArray(vendors.id, vendorIds))
    : []
  const vendorMap = new Map(vendorRows.map((v) => [v.id, v]))

  const result = rows.map((a) => ({
    id: a.id,
    asset_code: a.assetCode,
    serial_number: a.serialNumber,
    model: a.model,
    mac_lan: a.macLan,
    mac_wlan: a.macWlan,
    vendor_id: a.vendorId,
    monthly_rent: a.monthlyRent ? Number(a.monthlyRent) : null,
    location: a.location,
    assigned_to: a.assignedTo,
    status: a.status,
    description: a.description,
    contract_start: a.contractStart ?? null,
    contract_end: a.contractEnd ?? null,
    is_active: a.isActive ?? true,
    created_at: a.createdAt ? a.createdAt.toISOString() : null,
    updated_at: a.updatedAt ? a.updatedAt.toISOString() : null,
    vendor: a.vendorId ? vendorMap.get(a.vendorId) || null : null,
  }))

  return NextResponse.json({ assets: result })
}
