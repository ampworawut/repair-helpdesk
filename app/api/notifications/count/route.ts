import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { getUnreadNotificationCount } from '@/db/index'

// GET /api/notifications/count — unread notification count for the bell badge.
export async function GET() {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const count = await getUnreadNotificationCount(profile.id)
  return NextResponse.json({ count })
}
