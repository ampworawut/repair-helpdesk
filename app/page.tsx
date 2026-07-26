'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase'
import { useProfile } from '@/contexts/profile-context'
import { RepairCase, STATUS_LABELS, type CaseStatus } from '@/types'
import { cn, timeAgo } from '@/lib/utils'
import { getMainLabel, type CaseMainCategory } from '@/lib/categories'
import { Card, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Stat } from '@/components/ui/stat'
import { EmptyState } from '@/components/ui/empty-state'
import { PlusCircle, FolderOpen, AlertTriangle, CircleAlert, PauseCircle } from 'lucide-react'
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts'

const DONUT_COLORS = ['hsl(var(--primary))', 'hsl(var(--success))', 'hsl(var(--warning))', '#8b5cf6', 'hsl(var(--muted-foreground))']

export default function DashboardPage() {
  const [allCases, setAllCases] = useState<RepairCase[]>([])
  const { profile } = useProfile()
  const [counts, setCounts] = useState({ total: 0, pending: 0, slaWarning: 0, breached: 0, onHold: 0 })
  const supabase = createClient()

  useEffect(() => { loadCases() }, [])

  async function loadCases() {
    const { data: allData } = await supabase
      .from('repair_cases')
      .select('*, asset:assets(asset_code, model)')
      .order('created_at', { ascending: false })
      .limit(200)
    const arr = (allData as unknown as RepairCase[]) || []
    setAllCases(arr)

    const now = new Date()
    let pending = 0, slaWarn = 0, breached = 0, onHold = 0
    arr.forEach(c => {
      if (c.status === 'cancelled') return
      if (['pending', 'responded', 'in_progress', 'on_hold'].includes(c.status)) pending++
      if (c.status === 'on_hold') onHold++
      if (c.sla_response_dl && c.status === 'pending') {
        const diff = new Date(c.sla_response_dl).getTime() - now.getTime()
        if (diff <= 0) breached++
        else if (diff < 3600000) slaWarn++
      }
      if (c.sla_onsite_dl && ['responded', 'in_progress'].includes(c.status)) {
        if (new Date(c.sla_onsite_dl).getTime() - now.getTime() <= 0) breached++
      }
    })
    setCounts({ total: arr.filter(c => c.status !== 'cancelled').length, pending, slaWarning: slaWarn, breached, onHold })
  }

  function weeklyTrend() {
    const map: Record<string, { created: number; closed: number }> = {}
    const now = new Date()
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now); d.setDate(d.getDate() - i)
      const key = d.toLocaleDateString('th-TH', { weekday: 'short' })
      map[key] = { created: 0, closed: 0 }
    }
    allCases.forEach(c => {
      if (c.status === 'cancelled') return
      const createdKey = new Date(c.created_at).toLocaleDateString('th-TH', { weekday: 'short' })
      if (map[createdKey]) map[createdKey].created++
      if (c.closed_at) {
        const closedKey = new Date(c.closed_at).toLocaleDateString('th-TH', { weekday: 'short' })
        if (map[closedKey]) map[closedKey].closed++
      }
    })
    return Object.entries(map).map(([day, v]) => ({ day, ...v }))
  }

  function categoryDist() {
    const map: Record<string, number> = {}
    allCases.forEach(c => {
      if (c.status === 'cancelled') return
      const label = getMainLabel((c as any).category as CaseMainCategory || 'other')
      map[label] = (map[label] || 0) + 1
    })
    return Object.entries(map).map(([name, count]) => ({ name, count }))
  }

  function slaSeverity(c: RepairCase): number {
    const now = Date.now()
    if (c.sla_response_dl && c.status === 'pending' && now > new Date(c.sla_response_dl).getTime()) return 3
    if (c.sla_onsite_dl && ['responded', 'in_progress'].includes(c.status) && now > new Date(c.sla_onsite_dl).getTime()) return 3
    if (c.sla_response_dl && c.status === 'pending' && now > new Date(c.sla_response_dl).getTime() - 3600000) return 2
    return c.status === 'pending' ? 1 : 0
  }

  // Work queue: non-terminal cases sorted by SLA severity (highest first).
  const queue = allCases
    .filter(c => !['closed', 'cancelled'].includes(c.status))
    .sort((a, b) => slaSeverity(b) - slaSeverity(a))
    .slice(0, 8)

  const dist = categoryDist()

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold leading-tight text-foreground">แดชบอร์ด</h1>
          <p className="text-[13px] text-muted-foreground">สวัสดี, {profile?.display_name || '...'}</p>
        </div>
        {profile?.role !== 'vendor_staff' && (
          <Button variant="primary" asChild>
            <Link href="/cases/new"><PlusCircle className="h-4 w-4" /> แจ้งซ่อมใหม่</Link>
          </Button>
        )}
      </div>

      {/* Stat strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat icon={<FolderOpen className="h-5 w-5" />} value={counts.pending} label="เปิดอยู่" tone="blue" />
        <Stat icon={<AlertTriangle className="h-5 w-5" />} value={counts.slaWarning} label="ใกล้เกินกำหนด" tone="amber" />
        <Stat icon={<CircleAlert className="h-5 w-5" />} value={counts.breached} label="เกินกำหนด" tone="rose" />
        <Stat icon={<PauseCircle className="h-5 w-5" />} value={counts.onHold} label="พักการดำเนินการ" tone="slate" />
      </div>

      {/* Work queue (lead) */}
      <Card>
        <CardHeader>
          <div>
            <CardTitle>รายการที่ต้องดำเนินการ</CardTitle>
            <CardDescription>เรียงตามความเร่งด่วนของ SLA</CardDescription>
          </div>
          <Button variant="ghost" size="sm" asChild>
            <Link href="/cases">ดูทั้งหมด →</Link>
          </Button>
        </CardHeader>
        {queue.length === 0 ? (
          <EmptyState icon="📭" title="ไม่มีเคสที่ต้องดำเนินการ" description="เมื่อมีเคสเข้ามา จะปรากฏที่นี่" />
        ) : (
          <div className="divide-y divide-border">
            {queue.map(c => {
              const sev = slaSeverity(c)
              return (
                <Link
                  key={c.id} href={`/cases/${c.id}`}
                  className="flex items-center gap-4 px-5 py-3.5 transition-colors hover:bg-muted"
                >
                  <span className={cn(
                    'h-2.5 w-2.5 shrink-0 rounded-full',
                    sev >= 3 ? 'bg-destructive' : sev === 2 ? 'bg-warning' : 'bg-muted-foreground/50'
                  )} />
                  <span className="w-[120px] shrink-0 font-mono text-[13px] text-muted-foreground">{c.case_no}</span>
                  <span className="flex-1 truncate text-[14px] font-medium text-foreground">{c.title}</span>
                  <span className="hidden w-[110px] shrink-0 text-[13px] text-muted-foreground md:block">{getMainLabel((c as any).category as CaseMainCategory || 'other')}</span>
                  <span className="hidden w-[90px] shrink-0 text-right text-[13px] text-muted-foreground md:block">{timeAgo(c.created_at)}</span>
                  <div className="w-[140px] shrink-0 text-right">
                    {sev >= 3 ? <Badge variant="danger">เกินกำหนด</Badge>
                      : sev === 2 ? <Badge variant="warning">ใกล้หมด</Badge>
                      : <Badge variant="neutral">{STATUS_LABELS[c.status as CaseStatus]}</Badge>}
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </Card>

      {/* Charts row */}
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>แนวโน้มรายสัปดาห์</CardTitle>
              <CardDescription>จำนวนเคสเปิด/ปิด 7 วันล่าสุด</CardDescription>
            </div>
          </CardHeader>
          <div className="p-5">
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={weeklyTrend()}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} />
                <YAxis tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} />
                <Tooltip contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 12, color: 'hsl(var(--card-foreground))' }} />
                <Bar dataKey="created" name="เปิดใหม่" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                <Bar dataKey="closed" name="ปิดแล้ว" fill="hsl(var(--success))" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>การกระจายตามหมวดหมู่</CardTitle>
              <CardDescription>เคสเปิดอยู่ทั้งหมด {counts.pending} รายการ</CardDescription>
            </div>
          </CardHeader>
          <div className="flex items-center gap-6 p-5">
            {dist.length > 0 ? (
              <>
                <ResponsiveContainer width={140} height={140}>
                  <PieChart>
                    <Pie data={dist} dataKey="count" nameKey="name" cx="50%" cy="50%" innerRadius={36} outerRadius={70} paddingAngle={2}>
                      {dist.map((_, i) => <Cell key={i} fill={DONUT_COLORS[i % DONUT_COLORS.length]} />)}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div className="flex-1 space-y-1.5 text-[13px]">
                  {dist.map((cat, i) => (
                    <div key={cat.name} className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: DONUT_COLORS[i % DONUT_COLORS.length] }} />
                      <span className="text-foreground">{cat.name}</span>
                      <span className="ml-auto tabular-nums text-muted-foreground">{cat.count}</span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="flex-1 text-center text-[13px] text-muted-foreground">ยังไม่มีข้อมูล</p>
            )}
          </div>
        </Card>
      </div>
    </div>
  )
}
