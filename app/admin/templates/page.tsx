import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { db } from '@/db/client'
import { ticketTemplates } from '@/db/schema'
import { getProfileByUserId } from '@/db/index'
import { desc } from 'drizzle-orm'
import TemplatesClient from './templates-client'
import type { TicketTemplate } from '@/types'
import { canManageTemplates } from '@/lib/permissions'

export default async function AdminTemplatesPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || !canManageTemplates(profile.role)) return null

  // Load ALL templates (including inactive) ordered by created_at desc, to match
  // the original Supabase query which did not filter on is_active.
  const rows = await db.select().from(ticketTemplates).orderBy(desc(ticketTemplates.createdAt))

  const templates: TicketTemplate[] = rows.map(r => ({
    id: r.id,
    name: r.name,
    description: r.description ?? null,
    category: r.category ?? null,
    priority: (r.priority as TicketTemplate['priority']) ?? null,
    title_template: r.title,
    description_template: null,
    is_active: r.isActive ?? true,
    created_by: r.createdBy ?? null,
    created_at: r.createdAt?.toISOString() ?? new Date().toISOString(),
    updated_at: r.updatedAt?.toISOString() ?? new Date().toISOString(),
  }))

  return <TemplatesClient initialTemplates={templates} />
}
