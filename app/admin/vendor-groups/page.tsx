import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { getProfileByUserId, listVendorGroups, listVendors } from '@/db/index'
import VendorGroupsClient from './vendor-groups-client'

export default async function AdminVendorGroupsPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || profile.role !== 'admin') redirect('/')

  const groups = await listVendorGroups()
  const vendorList = await listVendors()

  return <VendorGroupsClient initialGroups={groups} initialVendors={vendorList} />
}
