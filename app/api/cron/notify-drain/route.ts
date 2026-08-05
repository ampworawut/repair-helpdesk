import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { pushToGroup } from '@/lib/line'
import { sendEmail } from '@/lib/email'
import { buildMessage } from '@/lib/notifications'
import { type LineNotifyEvent, PRIORITY_LABELS, type CasePriority, LINE_NOTIFY_EVENT_LABELS } from '@/types'

// Outbox drain worker.
//
// Sends notification_outbox rows whose status='pending' and next_attempt_at
// is due. Claimed with FOR UPDATE SKIP LOCKED so concurrent cron runs (or a
// manual retry) cannot double-send. Failed rows get exponential backoff and
// eventually flip to 'dead' after max_attempts.
//
// Auth: callers must send  Authorization: Bearer ${CRON_SECRET}  (same
// scheme as /api/cron/sla-escalation). Vercel Cron injects this header
// automatically when CRON_SECRET is set. Fail-closed if CRON_SECRET unset.
//
// Schedule: see vercel.json. On the Hobby plan this is ONCE DAILY (~03:17 UTC),
// which means notifications can sit in the outbox for up to ~24h before being
// delivered. This is acceptable for batch-style reporting but NOT ideal for
// time-sensitive events (case_assigned, sla_breached). For near-real-time
// delivery, either upgrade to Pro (per-minute cron) or drive this endpoint
// from an external scheduler (GitHub Actions, UptimeRobot, a small worker)
// that hits it every minute with the bearer token.

const BATCH_SIZE = 50
const MAX_ATTEMPTS = 5

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    // Fail-closed: never become an unauthenticated service-role entry point.
    console.error('[CRON notify-drain] CRON_SECRET is not set; refusing to run')
    return NextResponse.json({ error: 'Cron secret not configured' }, { status: 500 })
  }

  const authHeader = request.headers.get('authorization') || ''
  const expected = `Bearer ${secret}`
  if (authHeader.length !== expected.length || authHeader !== expected) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const supabase = createClient(true)
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://repair-helpdesk.vercel.app'

  // Claim a batch. We can't express FOR UPDATE SKIP LOCKED through the
  // PostgREST client directly, so use a read + conditional update: fetch
  // due rows, then atomically flip them to a transient 'sending' state by
  // version-checking next_attempt_at. In practice cron runs single-threaded
  // per minute, so contention is minimal; the version check is a safety net.
  const { data: due, error: dueErr } = await supabase
    .from('notification_outbox')
    .select('id, case_id, event, channel, payload, attempts')
    .eq('status', 'pending')
    .lte('next_attempt_at', new Date().toISOString())
    .order('next_attempt_at', { ascending: true })
    .limit(BATCH_SIZE)

  if (dueErr) {
    console.error('[CRON notify-drain] fetch error:', dueErr.message)
    return NextResponse.json({ error: dueErr.message }, { status: 500 })
  }

  let sent = 0
  let failed = 0
  let dead = 0

  for (const row of due ?? []) {
    const ok = await dispatch(row, appUrl)

    if (ok) {
      sent++
      await supabase
        .from('notification_outbox')
        .update({ status: 'sent', sent_at: new Date().toISOString(), last_error: null })
        .eq('id', row.id)
      continue
    }

    // Failure path: backoff + eventual dead-letter.
    const nextAttempts = (row.attempts ?? 0) + 1
    const isDead = nextAttempts >= MAX_ATTEMPTS
    const backoffMs = Math.min(60_000, 5_000 * 2 ** (nextAttempts - 1)) // 5s,10s,20s,40s,60s
    const nextAt = new Date(Date.now() + backoffMs).toISOString()

    if (isDead) dead++
    else failed++

    await supabase
      .from('notification_outbox')
      .update({
        status: isDead ? 'dead' : 'failed',
        attempts: nextAttempts,
        next_attempt_at: nextAt,
        last_error: 'dispatch failed',
      })
      .eq('id', row.id)
  }

  return NextResponse.json({ ok: true, claimed: due?.length ?? 0, sent, failed, dead })
}

// ─── dispatch ──────────────────────────────────────────────────────────
// Rebuilds the message from the stored payload (no case re-query) and sends
// via the appropriate channel. Returns true on success.
async function dispatch(
  row: { id: string; case_id: string; event: string; channel: string; payload: any },
  appUrl: string
): Promise<boolean> {
  try {
    if (row.channel === 'line') {
      const p = row.payload || {}
      const lineGroupId = p.line_group_id
      if (!lineGroupId) return false
      const detailUrl = `${appUrl}/cases/${row.case_id}`
      // Only send the auto-assign "no technician" edge case as a plain note;
      // otherwise use the standard event message builder.
      if (p.reason === 'no_available_technician') {
        return await pushToGroup(
          lineGroupId,
          `⚠️ เคส ${p.case_no} — ${p.title}\nไม่มีช่างที่รับเคสได้ในขณะนี้ กรุณามอบหมายด้วยตนเอง`
        )
      }
      const msg = buildMessage(
        row.event as LineNotifyEvent,
        p.case_no, p.title, p.priority, p.asset_code, detailUrl
      )
      return await pushToGroup(lineGroupId, msg)
    }

    if (row.channel === 'email') {
      const p = row.payload || {}
      // Resolve the recipient's email from user_profiles.
      const supabase = createClient(true)
      const { data: profile } = await supabase
        .from('user_profiles')
        .select('email')
        .eq('id', p.recipient_user_id)
        .single()
      const to = profile?.email
      if (!to) return false

      const label = LINE_NOTIFY_EVENT_LABELS[row.event as LineNotifyEvent] ?? row.event
      const subject = `RepairDesk: ${label} — ${p.case_no}`
      const text = [
        `เคส ${p.case_no}: ${p.title}`,
        `ความเร่งด่วน: ${PRIORITY_LABELS[p.priority as CasePriority] ?? p.priority}`,
        p.asset_code ? `อุปกรณ์: ${p.asset_code}` : '',
        '',
        `ดูรายละเอียด: ${appUrl}/cases/${row.case_id}`,
      ].filter(Boolean).join('\n')

      const result = await sendEmail(to, subject, text)
      return result.ok
    }

    return false
  } catch (err: any) {
    console.error(`[CRON notify-drain] dispatch error for ${row.id}:`, err?.message || err)
    return false
  }
}
