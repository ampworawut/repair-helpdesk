import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { getProfileByUserId, deleteUserCascade } from '@/db/index'

export async function DELETE(req: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const profile = await getProfileByUserId(session.user.id)
    if (!profile || profile.role !== 'admin') {
      return NextResponse.json({ error: 'Admin only' }, { status: 403 })
    }

    const { userId } = await req.json()
    if (!userId) {
      return NextResponse.json({ error: 'Missing userId' }, { status: 400 })
    }

    // Deleting from users cascades to user_profiles (FK ON DELETE CASCADE),
    // so a single delete handles both — no need for a second query.
    await deleteUserCascade(userId)

    return NextResponse.json({ success: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}
