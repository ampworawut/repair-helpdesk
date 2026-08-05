// lib/notifications.ts — LINE message builders (pure functions).
//
// After the notification-outbox migration, the actual send logic lives in the
// drain worker (app/api/cron/notify-drain/route.ts) which calls pushToGroup
// directly. The Supabase query helpers that used to live here (notifyCaseEvent,
// notifyBulkCaseCreated, isEventEnabled, getLineGroupId) are now dead code —
// the outbox RPC (record_case_event) replaced them. This file retains only
// the pure message-text builders used by the drain worker.

import { LineNotifyEvent, PRIORITY_LABELS, type CasePriority } from '@/types'

export function buildFlexMessage(
  event: LineNotifyEvent,
  caseNo: string,
  title: string,
  priority: string,
  assetCode?: string,
  detailUrl?: string
): any {
  const label: Record<string, string> = {
    case_created: '🆕 แจ้งซ่อมใหม่', case_assigned: '👤 ได้รับมอบหมาย',
    case_in_progress: '🔧 เริ่มดำเนินการ', case_on_hold: '⏸️ พักเคส',
    case_resolved: '✅ ดำเนินการเสร็จสิ้น', case_closed: '🔒 ปิดเคส',
    case_cancelled: '❌ ยกเลิกเคส', new_comment: '💬 ความคิดเห็นใหม่',
    sla_warning: '⚠️ SLA ใกล้ถึงกำหนด', sla_breached: '🚨 เกิน SLA แล้ว',
    confirmation_requested: '✋ รอยืนยันการแก้ไข',
  }

  const priorityColor = priority === 'critical' ? '#EF4444' : '#6B7280'
  const priorityLabel = PRIORITY_LABELS[priority as CasePriority] || priority

  return {
    type: 'flex',
    altText: `${label[event] || event}: ${caseNo} - ${title}`,
    contents: {
      type: 'bubble',
      header: {
        type: 'box', layout: 'vertical',
        contents: [
          { type: 'text', text: label[event] || event, weight: 'bold', size: 'md', color: '#1F2937' },
        ],
      },
      body: {
        type: 'box', layout: 'vertical', spacing: 'sm',
        contents: [
          { type: 'text', text: `📋 ${caseNo}`, weight: 'bold', size: 'sm', color: '#2563EB' },
          { type: 'text', text: title, wrap: true, size: 'sm', color: '#374151' },
          { type: 'text', text: `${priority === 'critical' ? '🔴' : '🟢'} ${priorityLabel}`, size: 'xs', color: priorityColor },
          ...(assetCode ? [{ type: 'text', text: `💻 ${assetCode}`, size: 'xs', color: '#6B7280' } as any] : []),
        ],
      },
      ...(detailUrl ? {
        footer: {
          type: 'box', layout: 'vertical',
          contents: [
            { type: 'button', style: 'primary', color: '#2563EB', height: 'sm',
              action: { type: 'uri', label: '🔗 ดูรายละเอียด', uri: detailUrl } },
          ],
        },
      } : {}),
    },
  }
}

// Exported so the outbox drain worker (app/api/cron/notify-drain) can rebuild
// the exact same message text from a stored payload, without re-querying the
// case. Kept in sync with buildFlexMessage above.
export function buildMessage(
  event: LineNotifyEvent,
  caseNo: string,
  title: string,
  priority: string,
  assetCode?: string,
  detailUrl?: string
): string {
  const emoji: Record<string, string> = {
    case_created: '🆕', case_assigned: '👤', case_in_progress: '🔧',
    case_on_hold: '⏸️', case_resolved: '✅', case_closed: '🔒',
    case_cancelled: '❌', new_comment: '💬', new_attachment: '📸',
    sla_warning: '⚠️', sla_breached: '🚨', confirmation_requested: '✋',
  }

  const label: Record<string, string> = {
    case_created: 'แจ้งซ่อมใหม่', case_assigned: 'ได้รับมอบหมาย',
    case_in_progress: 'เริ่มดำเนินการ', case_on_hold: 'พักเคส',
    case_resolved: 'ดำเนินการเสร็จสิ้น', case_closed: 'ปิดเคส',
    case_cancelled: 'ยกเลิกเคส', new_comment: 'ความคิดเห็นใหม่',
    new_attachment: 'แนบไฟล์ใหม่', sla_warning: '⚠️ SLA ใกล้ถึงกำหนด',
    sla_breached: '🚨 เกิน SLA แล้ว', confirmation_requested: 'รอยืนยันการแก้ไข',
  }

  const priorityEmoji: Record<string, string> = { low: '🟢', critical: '🔴' }
  const priorityLabel = PRIORITY_LABELS[priority as CasePriority] || priority

  let msg = `${emoji[event] || ''} ${label[event] || event}\n\n`
  msg += `📋 เคส: ${caseNo}\n📝 ${title}\n`
  msg += `${priorityEmoji[priority] || ''} ความเร่งด่วน: ${priorityLabel}\n`
  if (assetCode) msg += `💻 อุปกรณ์: ${assetCode}\n`
  if (detailUrl) msg += `\n🔗 ดูรายละเอียด: ${detailUrl}\n`

  return msg
}
