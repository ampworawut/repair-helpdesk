import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { getEmailConfig, getProfileByUserId } from '@/db/index'
import EmailClient, { type EmailConfig } from './email-client'

const DEFAULT_CONFIG: EmailConfig = {
  enabled: false, provider: 'resend', from_address: 'RepairDesk <noreply@repairdesk.app>',
  resend_api_key: '', smtp_host: '', smtp_port: 587, smtp_user: '', smtp_pass: '',
  notify_on_create: true, notify_on_assign: true, notify_on_resolve: true,
  notify_on_close: true, notify_on_sla_breach: true,
}

export default async function EmailConfigPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || profile.role !== 'admin') redirect('/')

  const row = await getEmailConfig()
  const config: EmailConfig = row
    ? {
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
      }
    : DEFAULT_CONFIG

  return <EmailClient initialConfig={config} />
}
