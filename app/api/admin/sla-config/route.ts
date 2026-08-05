import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { db } from '@/db/client'
import { slaConfig } from '@/db/schema'
import { getProfileByUserId } from '@/db/index'
import { eq } from 'drizzle-orm'

export async function GET() {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const profile = await getProfileByUserId(session.user.id)
    if (!profile || profile.role !== 'admin') {
      return NextResponse.json({ error: 'Admin only' }, { status: 403 })
    }

    const rows = await db.select().from(slaConfig).where(eq(slaConfig.id, 1)).limit(1)
    const row = rows[0]
    if (!row) return NextResponse.json({})

    return NextResponse.json({
      id: row.id,
      response_hours: row.responseHours ? Number(row.responseHours) : 4,
      onsite_hours: row.onsiteHours ? Number(row.onsiteHours) : 18,
      work_start_hour: row.workStartHour,
      work_start_min: row.workStartMin,
      work_end_hour: row.workEndHour,
      work_end_min: row.workEndMin,
    })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}

export async function PUT(req: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const profile = await getProfileByUserId(session.user.id)
    if (!profile || profile.role !== 'admin') {
      return NextResponse.json({ error: 'Admin only' }, { status: 403 })
    }

    const body = await req.json()

    const values = {
      id: 1,
      responseHours: String(body.response_hours),
      onsiteHours: String(body.onsite_hours),
      workStartHour: body.work_start_hour,
      workStartMin: body.work_start_min,
      workEndHour: body.work_end_hour,
      workEndMin: body.work_end_min,
      updatedBy: session.user.id,
      updatedAt: new Date(),
    }

    const updated = await db.update(slaConfig).set(values).where(eq(slaConfig.id, 1)).returning({ id: slaConfig.id })
    if (updated.length === 0) {
      await db.insert(slaConfig).values(values)
    }

    return NextResponse.json({ ok: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}
