import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { db } from '@/db/client'
import { vendors, vendorGroups } from '@/db/schema'
import { getProfileByUserId, listVendorGroups } from '@/db/index'
import { desc, eq } from 'drizzle-orm'
import VendorsClient from './vendors-client'
import type { Vendor, VendorGroup } from '@/types'

export default async function AdminVendorsPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || profile.role !== 'admin') redirect('/')

  // Load vendors with their group name in one join. Order by created_at desc to
  // match the original Supabase query.
  const rows = await db.select({
    id: vendors.id,
    name: vendors.name,
    code: vendors.code,
    contact: vendors.contact,
    email: vendors.email,
    phone: vendors.phone,
    is_active: vendors.isActive,
    group_id: vendors.groupId,
    vendor_type: vendors.vendorType,
    auto_assign_enabled: vendors.autoAssignEnabled,
    max_active_tickets: vendors.maxActiveTickets,
    auto_assign_strategy: vendors.autoAssignStrategy,
    escalation_chain: vendors.escalationChain,
    created_at: vendors.createdAt,
    updated_at: vendors.updatedAt,
    group_id_value: vendorGroups.id,
    group_name: vendorGroups.name,
  })
    .from(vendors)
    .leftJoin(vendorGroups, eq(vendorGroups.id, vendors.groupId))
    .orderBy(desc(vendors.createdAt))

  const vendorList: Vendor[] = rows.map(r => ({
    id: r.id,
    name: r.name,
    code: r.code,
    contact: r.contact,
    email: r.email,
    phone: r.phone,
    is_active: r.is_active ?? true,
    group_id: r.group_id,
    vendor_type: (r.vendor_type as Vendor['vendor_type']) ?? 'company',
    auto_assign_enabled: r.auto_assign_enabled ?? false,
    max_active_tickets: r.max_active_tickets ?? 10,
    auto_assign_strategy: (r.auto_assign_strategy as Vendor['auto_assign_strategy']) ?? null,
    escalation_chain: (r.escalation_chain as Vendor['escalation_chain']) ?? null,
    vendor_group: r.group_id_value ? { id: r.group_id_value, name: r.group_name } as VendorGroup : undefined,
    created_at: r.created_at?.toISOString() ?? new Date().toISOString(),
    updated_at: r.updated_at?.toISOString() ?? new Date().toISOString(),
  }))

  const groups = await listVendorGroups()

  return <VendorsClient initialVendors={vendorList} groups={groups} />
}
