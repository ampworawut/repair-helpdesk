import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { listLocations } from '@/db/index'

// GET /api/locations — active locations, ordered by sort_order.
export async function GET() {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const locations = await listLocations()
  return NextResponse.json({ locations })
}
