import { createClient } from '@/lib/supabase-server'

// Single source of truth for outbound email.
//
// Extracted from app/api/email/route.ts so the outbox drain worker
// (app/api/cron/notify-drain) can send through the SAME provider logic
// without making a self-HTTP round-trip (and without duplicating the
// Resend/SMTP branching). Closes the "two email code paths" smell (#9).
//
// Returns { ok, mode } where mode is 'sent' | 'log' (no API key) | 'disabled'.

export interface SendEmailResult {
  ok: boolean
  mode?: 'sent' | 'log' | 'disabled' | 'unknown_provider'
  error?: string
}

export async function sendEmail(
  to: string,
  subject: string,
  text: string
): Promise<SendEmailResult> {
  const supabase = createClient(true)
  const { data: config } = await supabase.from('email_config').select('*').single()

  if (!config?.enabled) {
    return { ok: false, mode: 'disabled' }
  }

  const from = config.from_address || 'RepairDesk <noreply@repairdesk.app>'

  if (config.provider === 'resend') {
    const apiKey = config.resend_api_key || process.env.RESEND_API_KEY
    if (!apiKey) {
      console.log(`[EMAIL] No API key — would send to ${to}: ${subject}\n${text}`)
      return { ok: true, mode: 'log' }
    }

    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, text }),
    })

    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      return { ok: false, error: (err as any)?.message || `HTTP ${res.status}` }
    }
    return { ok: true, mode: 'sent' }
  }

  if (config.provider === 'smtp') {
    // SMTP via nodemailer would go here — for now log (matches prior behavior).
    console.log(`[EMAIL SMTP] ${config.smtp_host}:${config.smtp_port} → ${to}: ${subject}`)
    return { ok: true, mode: 'log' }
  }

  return { ok: false, mode: 'unknown_provider' }
}
