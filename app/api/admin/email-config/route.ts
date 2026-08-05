import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { db } from '@/db/client'
import { emailConfig } from '@/db/schema'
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

    const rows = await db.select().from(emailConfig).where(eq(emailConfig.id, 1)).limit(1)
    const row = rows[0]
    if (!row) return NextResponse.json({})

    return NextResponse.json({
      id: row.id,
      enabled: row.enabled,
      provider: row.provider,
      from_address: row.fromAddress,
      resend_api_key: row.resendApiKey ?? '',
      smtp_host: row.smtpHost ?? '',
      smtp_port: row.smtpPort ?? 587,
      smtp_user: row.smtpUser ?? '',
      smtp_pass: row.smtpPass ?? '',
      notify_on_create: row.notifyOnCreate,
      notify_on_assign: row.notifyOnAssign,
      notify_on_resolve: row.notifyOnResolve,
      notify_on_close: row.notifyOnClose,
      notify_on_sla_breach: row.notifyOnSlaBreach,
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
      enabled: body.enabled,
      provider: body.provider,
      fromAddress: body.from_address,
      resendApiKey: body.resend_api_key ?? '',
      smtpHost: body.smtp_host ?? '',
      smtpPort: body.smtp_port ?? 587,
      smtpUser: body.smtp_user ?? '',
      smtpPass: body.smtp_pass ?? '',
      notifyOnCreate: body.notify_on_create,
      notifyOnAssign: body.notify_on_assign,
      notifyOnResolve: body.notify_on_resolve,
      notifyOnClose: body.notify_on_close,
      notifyOnSlaBreach: body.notify_on_sla_breach,
      updatedBy: session.user.id,
      updatedAt: new Date(),
    }

    // Upsert: try update first, fall back to insert if the singleton row is missing.
    const updated = await db.update(emailConfig).set(values).where(eq(emailConfig.id, 1)).returning({ id: emailConfig.id })
    if (updated.length === 0) {
      await db.insert(emailConfig).values(values)
    }

    return NextResponse.json({ ok: true })
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Internal error' }, { status: 500 })
  }
}
