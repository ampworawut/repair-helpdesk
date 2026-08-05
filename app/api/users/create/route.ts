import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import { auth } from '@/auth'
import { getProfileByUserId, createUserWithProfile } from '@/db/index'
import type { UserRole } from '@/types'

export async function POST(req: NextRequest) {
  try {
    // Auth check — Auth.js session from the JWT cookie.
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const profile = await getProfileByUserId(session.user.id)
    if (!profile || profile.role !== 'admin') {
      return NextResponse.json({ error: 'Admin only' }, { status: 403 })
    }

    const { email, password, display_name, role, vendor_id, vendor_group_id } = await req.json()

    if (!email || !password || !display_name || !role) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    if (password.length < 6) {
      return NextResponse.json({ error: 'รหัสผ่านต้องมีอย่างน้อย 6 ตัวอักษร' }, { status: 400 })
    }

    // Hash the password (was done by Supabase before; now our responsibility).
    const passwordHash = bcrypt.hashSync(password, 10)

    // Two-step create with compensation (mirrors the old auth.admin.createUser path).
    const created = await createUserWithProfile({
      email,
      passwordHash,
      displayName: display_name,
      role: role as UserRole,
      vendorId: vendor_id || null,
      vendorGroupId: vendor_group_id || null,
    })

    return NextResponse.json({
      success: true,
      user: { id: created.userId, email, display_name, role },
    })
  } catch (err: any) {
    // Duplicate email raises a unique-violation; surface a friendly message.
    if (err.message?.includes('duplicate') || err.code === '23505') {
      return NextResponse.json({ error: 'อีเมลนี้มีอยู่ในระบบแล้ว' }, { status: 409 })
    }
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}
