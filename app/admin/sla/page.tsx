import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { getSlaConfig, getProfileByUserId } from '@/db/index'
import SlaClient, { type SLAConfig } from './sla-client'

const DEFAULT_CONFIG: SLAConfig = {
  response_hours: 4,
  onsite_hours: 18,
  work_start_hour: 8,
  work_start_min: 30,
  work_end_hour: 17,
  work_end_min: 30,
}

export default async function SLAConfigPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || profile.role !== 'admin') redirect('/')

  const row = await getSlaConfig()
  const config: SLAConfig = row
    ? {
        response_hours: row.responseHours ? Number(row.responseHours) : 4,
        onsite_hours: row.onsiteHours ? Number(row.onsiteHours) : 18,
        work_start_hour: row.workStartHour,
        work_start_min: row.workStartMin,
        work_end_hour: row.workEndHour,
        work_end_min: row.workEndMin,
      }
    : DEFAULT_CONFIG

  return <SlaClient initialConfig={config} />
}
