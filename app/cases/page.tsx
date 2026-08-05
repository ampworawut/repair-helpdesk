'use client'

import { useEffect, useState } from 'react'
import { useProfile } from '@/contexts/profile-context'
import { RepairCase, STATUS_LABELS, PRIORITY_LABELS, STATUS_COLORS, PRIORITY_COLORS, CaseStatus } from '@/types'
import { getMainLabel, getMainColor, type CaseMainCategory } from '@/lib/categories'
import { cn, formatDateTime, timeAgo } from '@/lib/utils'
import Link from 'next/link'
import { Search, Calendar, CheckSquare, X, UserPlus } from 'lucide-react'
import { toast } from 'sonner'

export default function CasesListPage() {
  const [cases, setCases] = useState<RepairCase[]>([])
  const { profile } = useProfile()
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkStatus, setBulkStatus] = useState('')
  const [bulking, setBulking] = useState(false)
  const [bulkAssign, setBulkAssign] = useState('')
  const [vendorStaff, setVendorStaff] = useState<any[]>([])

  useEffect(() => {
    async function loadStaff() {
      if (profile?.role !== 'admin' && profile?.role !== 'supervisor') return
      try {
        const res = await fetch('/api/users?role=vendor_staff&active=true')
        if (!res.ok) return
        const data = await res.json()
        setVendorStaff(data.users || [])
      } catch { /* endpoint optional */ }
    }
    loadStaff()
  }, [profile?.role])

  useEffect(() => { loadCases() }, [statusFilter, priorityFilter, dateFrom, dateTo])

  async function loadCases() {
    setLoading(true)
    const params = new URLSearchParams()
    if (statusFilter !== 'all') params.set('status', statusFilter)
    if (priorityFilter !== 'all') params.set('priority', priorityFilter)
    if (dateFrom) params.set('dateFrom', dateFrom)
    if (dateTo) params.set('dateTo', dateTo)
    const res = await fetch(`/api/cases?${params.toString()}`)
    const data = await res.json()
    const casesData = (data.cases as RepairCase[]) || []
    setCases(casesData)
    setSelected(new Set())
    setLoading(false)
  }

  const filtered = cases.filter(c =>
    search === '' || c.case_no.toLowerCase().includes(search.toLowerCase()) ||
    c.title.toLowerCase().includes(search.toLowerCase()) ||
    (c as any).asset?.asset_code?.toLowerCase().includes(search.toLowerCase())
  )

  function toggleSelect(id: string) {
    setSelected(prev => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next })
  }
  function toggleAll() {
    if (selected.size === filtered.length) setSelected(new Set())
    else setSelected(new Set(filtered.map(c => c.id)))
  }

  async function applyBulkStatus() {
    if (!bulkStatus || selected.size === 0) return
    setBulking(true)
    const ids = [...selected]

    try {
      const res = await fetch('/api/cases/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, status: bulkStatus }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || 'ไม่สามารถอัปเดตได้')
        return
      }

      const updated: number = data.updatedCount ?? 0
      const skipped: { id: string; reason: string }[] = data.skipped ?? []
      const label = STATUS_LABELS[bulkStatus as CaseStatus] || bulkStatus
      if (skipped.length === 0) {
        toast.success(`อัปเดต ${updated} รายการเป็น "${label}"`)
      } else {
        toast.message(
          `อัปเดต ${updated} รายการ, ข้าม ${skipped.length} รายการ`,
          { description: skipped.map(s => `• ${s.reason}`).join('\n') }
        )
      }
    } catch (err) {
      console.error('[bulk status] error:', err)
      toast.error('ไม่สามารถติดต่อเซิร์ฟเวอร์ได้')
    } finally {
      setBulking(false)
      setBulkStatus('')
      loadCases()
    }
  }

  async function applyBulkAssign() {
    if (!bulkAssign || selected.size === 0) return
    setBulking(true)
    const ids = [...selected]
    try {
      const res = await fetch('/api/cases/bulk-assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, assigned_to: bulkAssign }),
      })
      const data = await res.json()
      if (!res.ok) {
        toast.error(data.error || 'ไม่สามารถมอบหมายได้')
      } else {
        toast.success(`มอบหมายช่าง ${ids.length} รายการ`)
      }
    } catch (err) {
      console.error('[bulk assign] error:', err)
      toast.error('ไม่สามารถติดต่อเซิร์ฟเวอร์ได้')
    } finally {
      setBulking(false)
      setBulkAssign('')
      loadCases()
    }
  }

  const isAdmin = profile?.role === 'admin' || profile?.role === 'supervisor'

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-gray-900">เคสซ่อมทั้งหมด</h1>
        {selected.size > 0 && isAdmin && (
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-500">{selected.size} รายการที่เลือก</span>
            <select value={bulkStatus} onChange={e => setBulkStatus(e.target.value)} className="px-3 py-2 border rounded-lg text-sm bg-white">
              <option value="">เปลี่ยนสถานะ...</option>
              <option value="closed">ปิดรายการ</option>
              <option value="cancelled">ยกเลิก</option>
            </select>
            <button onClick={applyBulkStatus} disabled={!bulkStatus || bulking}
              className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition text-sm font-medium">
              <CheckSquare className="w-4 h-4" /> ใช้
            </button>
            {vendorStaff.length > 0 && (
              <>
                <select value={bulkAssign} onChange={e => setBulkAssign(e.target.value)} className="px-3 py-2 border rounded-lg text-sm bg-white">
                  <option value="">มอบหมายช่าง...</option>
                  {vendorStaff.map(s => <option key={s.id} value={s.id}>{s.display_name}</option>)}
                </select>
                <button onClick={applyBulkAssign} disabled={!bulkAssign || bulking}
                  className="flex items-center gap-1.5 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 transition text-sm font-medium">
                  <UserPlus className="w-4 h-4" /> มอบหมาย
                </button>
              </>
            )}
            <button onClick={() => setSelected(new Set())} className="p-2 text-gray-400 hover:text-gray-600"><X className="w-4 h-4" /></button>
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl border p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input type="text" value={search} onChange={e => setSearch(e.target.value)}
              placeholder="ค้นหาเลขเคส, หัวข้อ, รหัสเครื่อง..." className="w-full pl-10 pr-4 py-2.5 border rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500" />
          </div>
          <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="px-4 py-2.5 border rounded-lg text-sm bg-white">
            <option value="all">ทุกสถานะ</option>
            <option value="pending">รอตอบรับ</option><option value="responded">รับเรื่องแล้ว</option>
            <option value="in_progress">ช่างเข้าดำเนินการ</option><option value="on_hold">พักการดำเนินการ</option>
            <option value="resolved">ดำเนินการเสร็จสิ้น</option><option value="closed">ปิดรายการ</option><option value="cancelled">ยกเลิก</option>
          </select>
          <select value={priorityFilter} onChange={e => setPriorityFilter(e.target.value)} className="px-4 py-2.5 border rounded-lg text-sm bg-white">
            <option value="all">ทุกความเร่งด่วน</option><option value="low">ปกติ</option><option value="critical">ด่วนมาก</option>
          </select>
        </div>
        <div className="flex items-center gap-3">
          <Calendar className="w-4 h-4 text-gray-400" />
          <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} className="px-3 py-2 border rounded-lg text-sm" />
          <span className="text-gray-400">ถึง</span>
          <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} className="px-3 py-2 border rounded-lg text-sm" />
          {(dateFrom || dateTo) && <button onClick={() => { setDateFrom(''); setDateTo('') }} className="text-xs text-red-500 hover:underline">ล้าง</button>}
        </div>
      </div>

      {/* Table */}
      <div className="bg-white rounded-xl border overflow-hidden">
        {loading ? <div className="p-8 text-center text-gray-400">กำลังโหลด...</div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-left">
                <tr>
                  {isAdmin && <th className="px-3 py-3 w-8"><input type="checkbox" checked={selected.size === filtered.length && filtered.length > 0} onChange={toggleAll} className="rounded" /></th>}
                  <th className="px-5 py-3 font-medium">เลขเคส</th>
                  <th className="px-5 py-3 font-medium">หัวข้อ</th>
                  <th className="px-5 py-3 font-medium">หมวดหมู่</th>
                  <th className="px-5 py-3 font-medium">เครื่อง</th>
                  <th className="px-5 py-3 font-medium hidden lg:table-cell">ผู้ให้เช่า</th>
                  <th className="px-5 py-3 font-medium hidden md:table-cell">ผู้แจ้ง</th>
                  <th className="px-5 py-3 font-medium">สถานะ</th>
                  <th className="px-5 py-3 font-medium">ความเร่งด่วน</th>
                  <th className="px-5 py-3 font-medium hidden lg:table-cell">วันที่</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map(c => (
                  <tr key={c.id} className="hover:bg-gray-50 transition-colors">
                    {isAdmin && <td className="px-3 py-3.5"><input type="checkbox" checked={selected.has(c.id)} onChange={() => toggleSelect(c.id)} className="rounded" /></td>}
                    <td className="px-5 py-3.5"><Link href={`/cases/${c.id}`} className="text-blue-600 font-medium hover:underline">{c.case_no}</Link></td>
                    <td className="px-5 py-3.5 font-medium text-gray-900 max-w-[250px] truncate">{c.title}</td>
                    <td className="px-5 py-3.5"><span className={cn('px-2 py-0.5 rounded-full text-xs font-medium', getMainColor((c.category as CaseMainCategory) || 'other'))}>{getMainLabel((c.category as CaseMainCategory) || 'other')}{(c as any).sub_category ? ` › ${(c as any).sub_category}` : ''}</span></td>
                    <td className="px-5 py-3.5 text-gray-600 text-xs font-mono">{(c as any).asset?.asset_code || '-'}</td>
                    <td className="px-5 py-3.5 hidden lg:table-cell">{(c as any).asset?.vendor ? <span className="text-sm text-gray-900">{(c as any).asset.vendor.name}</span> : <span className="text-gray-400">-</span>}</td>
                    <td className="px-5 py-3.5 text-gray-600 hidden md:table-cell">{(c as any).created_by_profile?.display_name || '-'}</td>
                    <td className="px-5 py-3.5"><span className={cn('px-2 py-0.5 rounded-full text-xs font-medium', STATUS_COLORS[c.status])}>{STATUS_LABELS[c.status]}</span></td>
                    <td className="px-5 py-3.5"><span className={cn('px-2 py-0.5 rounded-full text-xs font-medium', PRIORITY_COLORS[c.priority])}>{PRIORITY_LABELS[c.priority]}</span></td>
                    <td className="px-5 py-3.5 text-gray-500 hidden md:table-cell">{timeAgo(c.created_at)}</td>
                  </tr>
                ))}
                {filtered.length === 0 && <tr><td colSpan={isAdmin ? 10 : 9} className="px-5 py-12 text-center text-gray-400">ไม่พบเคส</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
