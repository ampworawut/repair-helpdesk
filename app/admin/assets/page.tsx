import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { db } from '@/db/client'
import { assets, vendors } from '@/db/schema'
import { getProfileByUserId } from '@/db/index'
import { asc, eq } from 'drizzle-orm'
import AssetsClient from './assets-client'
import type { Asset, Vendor } from '@/types'
import { canManageAssets } from '@/lib/permissions'

export default async function AdminAssetsPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || !canManageAssets(profile.role)) redirect('/')

  // Load assets joined with their vendor, plus the active vendor list.
  const [assetRows, vendorRows] = await Promise.all([
    db.select({
      id: assets.id,
      asset_code: assets.assetCode,
      serial_number: assets.serialNumber,
      model: assets.model,
      mac_lan: assets.macLan,
      mac_wlan: assets.macWlan,
      vendor_id: assets.vendorId,
      monthly_rent: assets.monthlyRent,
      location: assets.location,
      assigned_to: assets.assignedTo,
      status: assets.status,
      description: assets.description,
      contract_start: assets.contractStart,
      contract_end: assets.contractEnd,
      is_active: assets.isActive,
      created_at: assets.createdAt,
      updated_at: assets.updatedAt,
      vendor_name: vendors.name,
    })
      .from(assets)
      .leftJoin(vendors, eq(vendors.id, assets.vendorId))
      .orderBy(asc(assets.assetCode)),
    db.select().from(vendors).where(eq(vendors.isActive, true)).orderBy(asc(vendors.name)),
  ])

  const assetList: Asset[] = assetRows.map(r => ({
    id: r.id,
    asset_code: r.asset_code,
    serial_number: r.serial_number,
    model: r.model,
    mac_lan: r.mac_lan,
    mac_wlan: r.mac_wlan,
    vendor_id: r.vendor_id,
    vendor: r.vendor_id && r.vendor_name
      ? { id: r.vendor_id, name: r.vendor_name } as Vendor
      : undefined,
    monthly_rent: r.monthly_rent ? Number(r.monthly_rent) : null,
    location: r.location,
    assigned_to: r.assigned_to,
    status: (r.status as Asset['status']) ?? 'available',
    description: r.description,
    contract_start: r.contract_start ?? null,
    contract_end: r.contract_end ?? null,
    is_active: r.is_active ?? true,
    created_at: r.created_at?.toISOString() ?? new Date().toISOString(),
    updated_at: r.updated_at?.toISOString() ?? new Date().toISOString(),
  }))

  // Map vendor rows to the Vendor interface for the create/edit dropdowns.
  const vendorList: Vendor[] = vendorRows.map(v => ({
    id: v.id,
    name: v.name,
    code: v.code,
    contact: v.contact,
    email: v.email,
    phone: v.phone,
    is_active: v.isActive ?? true,
    group_id: v.groupId,
    vendor_type: (v.vendorType as Vendor['vendor_type']) ?? 'company',
    auto_assign_enabled: v.autoAssignEnabled ?? false,
    max_active_tickets: v.maxActiveTickets ?? 10,
    auto_assign_strategy: (v.autoAssignStrategy as Vendor['auto_assign_strategy']) ?? null,
    escalation_chain: (v.escalationChain as Vendor['escalation_chain']) ?? null,
    created_at: v.createdAt?.toISOString() ?? new Date().toISOString(),
    updated_at: v.updatedAt?.toISOString() ?? new Date().toISOString(),
  }))

  return <AssetsClient initialAssets={assetList} vendors={vendorList} />
}
