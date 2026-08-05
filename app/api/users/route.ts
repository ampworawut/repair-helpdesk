import { NextRequest, NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { listProfilesByRole, listActiveVendorStaff } from '@/db/index'
import type { UserRole } from '@/types'

// GET /api/users?role=vendor_staff&active=true — list user profiles by role.
// Used by the cases list page to populate the bulk-assign technician dropdown.
export async function GET(req: NextRequest) {
  const profile = await getCurrentUser()
  if (!profile) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (profile.role !== 'admin' && profile.role !== 'supervisor') {
    return NextResponse.json({ error: 'Admin or supervisor only' }, { status: 403 })
  }

  const { searchParams } = new URL(req.url)
  const role = searchParams.get('role') as UserRole | null

  let users
  if (role === 'vendor_staff') {
    users = await listActiveVendorStaff(null, null)
  } else if (role) {
    users = await listProfilesByRole(role)
  } else {
    users = await listActiveVendorStaff(null, null)
  }

  return NextResponse.json({
    users: users.map((u) => ({ id: u.id, display_name: u.display_name, role: u.role })),
  })
}
