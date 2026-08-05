import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { db, pool } from '@/db/client'
import { holidays } from '@/db/schema'
import { getProfileByUserId } from '@/db/index'
import { asc, eq } from 'drizzle-orm'

export async function GET() {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const rows = await db.select({
      id: holidays.id,
      date: holidays.date,
      name: holidays.name,
    }).from(holidays).orderBy(asc(holidays.date))

    return NextResponse.json(rows)
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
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

    // Bulk import
    if (body.holidays && Array.isArray(body.holidays)) {
      const client = await pool.connect()
      try {
        await client.query(
          `INSERT INTO holidays (date, name, created_by)
           VALUES ${body.holidays.map((_: any, i: number) => `($${i * 3 + 1}, $${i * 3 + 2}, $${i * 3 + 3})`).join(', ')}
           ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name`,
          body.holidays.flatMap((h: any) => [h.date, h.name, session.user.id]),
        )
      } finally {
        client.release()
      }
      return NextResponse.json({ ok: true, count: body.holidays.length })
    }

    // Single add
    await db.insert(holidays).values({
      date: body.date,
      name: body.name,
      createdBy: session.user.id,
    })
    return NextResponse.json({ ok: true })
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

    const { id, date, name } = await req.json()
    await db.update(holidays).set({ date, name }).where(eq(holidays.id, id))
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}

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

    const { id } = await req.json()
    await db.delete(holidays).where(eq(holidays.id, id))
    return NextResponse.json({ ok: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}
