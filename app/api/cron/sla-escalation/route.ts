import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'

// Authenticated SLA escalation cron.
// Callers must send: Authorization: Bearer ${CRON_SECRET}
// Configure CRON_SECRET in env and have your scheduler (e.g. Vercel Cron) send the same value.
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    // Fail-closed: if the secret is not configured we must not run, otherwise the
    // endpoint becomes an unauthenticated service-role entry point.
    console.error('[CRON] CRON_SECRET is not set; refusing to run sla-escalation')
    return NextResponse.json({ error: 'Cron secret not configured' }, { status: 500 })
  }

  const authHeader = request.headers.get('authorization') || ''
  const expected = `Bearer ${secret}`
  // Constant-time-ish comparison to avoid trivial timing leaks.
  if (authHeader.length !== expected.length || authHeader !== expected) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const supabase = createClient(true)

  // Run auto-escalation. This SECURITY DEFINER function bumps escalation_level
  // for breached cases, inserts activity + notifications. It is the single
  // source of truth for escalation.
  const { error } = await supabase.rpc('auto_escalate_cases')
  if (error) {
    console.error('[CRON] Escalation error:', error.message)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // NOTE: a previous version of this route also ran
  //   UPDATE repair_cases SET status = 'expired' ...
  // That was removed because 'expired' is not in the valid_case_status CHECK
  // constraint, so every matched row raised a constraint violation that was
  // only console.error'd while the endpoint returned { ok: true }.
  // Escalation is fully handled by auto_escalate_cases() above.

  return NextResponse.json({ ok: true, escalated: true })
}
