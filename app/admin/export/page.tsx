import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { getProfileByUserId } from '@/db/index'
import ExportClient from './export-client'

export default async function ExportPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || profile.role !== 'admin') redirect('/')

  return <ExportClient />
}
