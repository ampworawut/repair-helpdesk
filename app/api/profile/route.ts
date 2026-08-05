import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'

// GET /api/profile — returns the current user's profile (role, vendor_id, ...).
export async function GET() {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(profile)
}
