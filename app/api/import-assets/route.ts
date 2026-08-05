import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getProfileByUserId } from '@/db/index'
import { db } from '@/db/client'
import { vendors, assets } from '@/db/schema'

const STATUS_MAP: Record<string, string> = {
  'ว่าง': 'available',
  'ใช้งาน': 'in_use',
  'รอดำเนินการ': 'pending',
  'ส่งซ่อม': 'under_repair',
  'รอทำลาย': 'retired',
}

function buddhistToAD(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null
  try {
    const parts = dateStr.trim().split('/')
    if (parts.length !== 3) return null
    const d = parts[0].padStart(2, '0')
    const m = parts[1].padStart(2, '0')
    let y = parseInt(parts[2], 10)
    if (y > 2500) y -= 543
    return `${y}-${m}-${d}`
  } catch { return null }
}

export async function POST(request: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || profile.role !== 'admin') {
    return NextResponse.json({ error: 'Admin only' }, { status: 403 })
  }

  try {
    const body = await request.json()
    const rows: any[][] = body.rows || []

    if (rows.length === 0) {
      return NextResponse.json({ error: 'No rows' }, { status: 400 })
    }

    // Pre-fetch vendors
    const allVendors = await db.select({ id: vendors.id, name: vendors.name }).from(vendors)
    const vendorMap = new Map<string, string>()
    for (const v of allVendors) vendorMap.set(v.name.trim(), v.id)

    // Convert rows to upsert-ready objects
    const assetRows: (typeof assets.$inferInsert)[] = []

    for (const row of rows) {
      const compName = row[2] ? String(row[2]).trim() : null
      if (!compName) continue

      let vendorId: string | null = null
      const vendorName = row[7] ? String(row[7]).trim() : null
      if (vendorName) {
        const existingId = vendorMap.get(vendorName)
        if (existingId) {
          vendorId = existingId
        } else {
          const [newVendor] = await db
            .insert(vendors)
            .values({ name: vendorName })
            .returning({ id: vendors.id })
          if (newVendor) {
            vendorId = newVendor.id
            vendorMap.set(vendorName, newVendor.id)
          }
        }
      }

      const statusThai = row[9] ? String(row[9]).trim() : null
      const status = statusThai ? (STATUS_MAP[statusThai] || 'available') : 'available'

      assetRows.push({
        assetCode: compName,
        serialNumber: row[0] ? String(row[0]).trim() : null,
        assignedTo: row[1] ? String(row[1]).trim() : null,
        model: row[5] ? String(row[5]).trim() : null,
        macLan: row[3] ? String(row[3]).trim() : null,
        macWlan: row[4] ? String(row[4]).trim() : null,
        monthlyRent: row[6] != null ? String(row[6]) : null,
        vendorId,
        location: row[8] ? String(row[8]).trim() : null,
        status,
        description: row[10] ? String(row[10]).trim() : null,
        contractStart: buddhistToAD(row[11] ? String(row[11]) : null),
        contractEnd: buddhistToAD(row[12] ? String(row[12]) : null),
      })
    }

    // Dedup — keep last occurrence of each asset_code (Postgres can't upsert same key twice)
    const deduped = new Map<string, typeof assets.$inferInsert>()
    for (const a of assetRows) {
      deduped.set(a.assetCode, a)
    }
    const unique = Array.from(deduped.values())
    const dupesRemoved = assetRows.length - unique.length

    // Bulk upsert — onConflict uses asset_code as key. Update all writable
    // columns on conflict (matches the old ignoreDuplicates:false behavior).
    await db
      .insert(assets)
      .values(unique)
      .onConflictDoUpdate({
        target: assets.assetCode,
        set: {
          serialNumber: assets.serialNumber,
          assignedTo: assets.assignedTo,
          model: assets.model,
          macLan: assets.macLan,
          macWlan: assets.macWlan,
          monthlyRent: assets.monthlyRent,
          vendorId: assets.vendorId,
          location: assets.location,
          status: assets.status,
          description: assets.description,
          contractStart: assets.contractStart,
          contractEnd: assets.contractEnd,
          updatedAt: new Date(),
        },
      })

    // count from upsert doesn't distinguish insert vs update. For large imports,
    // return count and note it's upserted. The client already knows the total.
    return NextResponse.json({
      success: true,
      upserted: assetRows.length,
      total: rows.length,
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Import failed' }, { status: 500 })
  }
}
