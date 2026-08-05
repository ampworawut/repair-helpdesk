import { NextRequest, NextResponse } from 'next/server'
import { sendEmail } from '@/lib/email'

export async function POST(req: NextRequest) {
  try {
    const { to, subject, text } = await req.json()
    if (!to || !subject || !text) {
      return NextResponse.json({ error: 'Missing fields' }, { status: 400 })
    }

    const result = await sendEmail(to, subject, text)

    if (!result.ok && result.mode === 'disabled') {
      return NextResponse.json({ ok: false, reason: 'Email notifications disabled' })
    }
    if (!result.ok) {
      return NextResponse.json({ error: result.error || 'Send failed' }, { status: 500 })
    }

    return NextResponse.json({ ok: true, mode: result.mode })
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
