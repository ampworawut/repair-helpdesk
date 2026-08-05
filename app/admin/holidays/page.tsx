import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { db } from '@/db/client'
import { holidays } from '@/db/schema'
import { getProfileByUserId } from '@/db/index'
import { asc } from 'drizzle-orm'
import HolidaysClient, { type Holiday } from './holidays-client'

export default async function HolidaysPage() {
  const session = await auth()
  if (!session?.user?.id) redirect('/login')

  const profile = await getProfileByUserId(session.user.id)
  if (!profile || profile.role !== 'admin') redirect('/')

  const rows = await db.select({
    id: holidays.id,
    date: holidays.date,
    name: holidays.name,
  }).from(holidays).orderBy(asc(holidays.date))

  const holidayList: Holiday[] = rows.map(r => ({
    id: r.id,
    // holidays.date is a Drizzle date column returning a Date; the client treats
    // it as a 'YYYY-MM-DD' string. Coerce to the canonical form.
    date: typeof r.date === 'string' ? r.date : (r.date as Date).toISOString().slice(0, 10),
    name: r.name,
  }))

  return <HolidaysClient initialHolidays={holidayList} />
}
