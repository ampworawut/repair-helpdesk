'use client'

import { useEffect, useState } from 'react'
import { CaseActivity } from '@/types'

// useRealtimeActivity — polls a case's activity log on an interval (replaces
// the Supabase realtime subscription on case_activity_log).
export function useRealtimeActivity(caseId: string) {
  const [activities, setActivities] = useState<CaseActivity[]>([])

  useEffect(() => {
    let active = true

    async function load() {
      try {
        const res = await fetch(`/api/cases/${caseId}/activity`)
        if (!res.ok) return
        const data = await res.json()
        if (active && Array.isArray(data.activities)) {
          setActivities(data.activities)
        }
      } catch { /* ignore polling errors */ }
    }

    load()
    const timer = setInterval(load, 15000)
    return () => { active = false; clearInterval(timer) }
  }, [caseId])

  return activities
}
