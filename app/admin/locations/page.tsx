import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { db } from '@/db/client'
import { locations } from '@/db/schema'
import { getProfileByUserId } from '@/db/index'
import { asc } from 'drizzle-orm'
import LocationsClient from './locations-client'
import type { Location } from '@/types'

export default async function AdminLocationsPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || profile.role !== 'admin') redirect('/')

  // Load ALL locations (including inactive) ordered by sort_order, to match the
  // original Supabase query which did not filter on is_active.
  const rows = await db.select().from(locations).orderBy(asc(locations.sortOrder))

  const locationList: Location[] = rows.map(r => ({
    id: r.id,
    name: r.name,
    building: r.building,
    floor: r.floor,
    is_active: r.isActive ?? true,
    sort_order: r.sortOrder ?? 0,
    created_at: r.createdAt?.toISOString() ?? new Date().toISOString(),
    updated_at: r.updatedAt?.toISOString() ?? new Date().toISOString(),
  }))

  return <LocationsClient initialLocations={locationList} />
}
