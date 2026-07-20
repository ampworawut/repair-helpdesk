'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Merge } from 'lucide-react'

type Props = {
  caseId: string
  caseNo: string
  /** Only admin/supervisor may merge. Caller computes this from profile.role. */
  canMerge: boolean
  /** Optional target case id, if already known. If omitted, user is prompted. */
  targetId?: string
}

type MergeResponse = {
  ok?: boolean
  message?: string
  moved_comments?: number
  moved_attachments?: number
  moved_activities?: number
  error?: string
}

export default function MergeCaseButton({ caseId, caseNo, canMerge }: Props) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  if (!canMerge) return null

  async function handleMerge() {
    const targetCaseNo = prompt(`รวมเคส ${caseNo} ไปยังหมายเลขเคสใด? (เช่น REP-26-0001)`)
    if (!targetCaseNo) return

    if (!confirm(`ย้ายข้อมูลทั้งหมดจาก ${caseNo} ไปยัง ${targetCaseNo}? เคสต้นทางจะถูกยกเลิก`)) return

    setBusy(true)
    try {
      const res = await fetch('/api/cases/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceId: caseId, targetCaseNo: targetCaseNo.trim() }),
      })
      const data: MergeResponse = await res.json()

      if (!res.ok || !data.ok) {
        toast.error(data.error || data.message || 'ไม่สามารถรวมเคสได้')
        return
      }

      toast.success(
        `รวมเคสสำเร็จ: ${data.message || caseNo}` +
        ` (ความคิดเห็น ${data.moved_comments ?? 0}, ไฟล์แนบ ${data.moved_attachments ?? 0})`
      )
      // The target case_no from the response message; navigate home — the user
      // can pick the target case from there. A direct jump is awkward because
      // we only have the case_no, not the id, on this client.
      router.push('/cases')
      router.refresh()
    } catch (err) {
      console.error('[merge] error:', err)
      toast.error('ไม่สามารถติดต่อเซิร์ฟเวอร์ได้')
    } finally {
      setBusy(false)
    }
  }

  return (
    <button
      onClick={handleMerge}
      disabled={busy}
      className="flex items-center gap-2 px-4 py-2.5 border border-purple-200 text-purple-600 rounded-lg hover:bg-purple-50 transition text-sm font-medium disabled:opacity-50"
    >
      <Merge className="w-4 h-4" /> {busy ? 'กำลังรวม...' : 'รวมเคส'}
    </button>
  )
}
