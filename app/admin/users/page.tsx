import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { db } from '@/db/client'
import { userProfiles, vendors } from '@/db/schema'
import { getProfileByUserId, listVendorGroups } from '@/db/index'
import { desc, eq } from 'drizzle-orm'
import UsersClient from './users-client'
import type { UserProfile } from '@/types'

export default async function AdminUsersPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || profile.role !== 'admin') return null

  // Load all user_profiles ordered by created_at desc, plus active vendors and
  // all vendor groups, to match the original Supabase queries.
  const [profileRows, vendorRows, vendorGroups] = await Promise.all([
    db.select().from(userProfiles).orderBy(desc(userProfiles.createdAt)),
    db.select({ id: vendors.id, name: vendors.name })
      .from(vendors)
      .where(eq(vendors.isActive, true)),
    listVendorGroups(),
  ])

  const users: UserProfile[] = profileRows.map(r => ({
    id: r.id,
    display_name: r.displayName,
    role: r.role as UserProfile['role'],
    vendor_id: r.vendorId,
    vendor_group_id: r.vendorGroupId,
    email: r.email,
    phone: r.phone,
    is_active: r.isActive ?? true,
    password_changed_at: null,
    created_at: r.createdAt?.toISOString() ?? new Date().toISOString(),
    updated_at: r.updatedAt?.toISOString() ?? new Date().toISOString(),
  }))

  return (
    <UsersClient
      initialUsers={users}
      vendors={vendorRows}
      vendorGroups={vendorGroups}
    />
  )
}
