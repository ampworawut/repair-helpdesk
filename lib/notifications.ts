import { createClient } from '@/lib/supabase-server';
import { pushToGroup } from '@/lib/line';
import { DEFAULT_LINE_NOTIFY_CONFIG } from '@/lib/notify-config';
import { LineNotifyEvent, LineNotifyConfig, PRIORITY_LABELS, type CasePriority } from '@/types';

async function isEventEnabled(
  vendorGroupId: string,
  event: LineNotifyEvent
): Promise<boolean> {
  const supabase = createClient(true);
  const { data } = await supabase
    .from('vendor_groups')
    .select('line_notify_config, line_group_id')
    .eq('id', vendorGroupId)
    .single();

  if (!data?.line_group_id) return false;

  const config = (data.line_notify_config || DEFAULT_LINE_NOTIFY_CONFIG) as LineNotifyConfig;
  return config[event] !== false;
}

async function getLineGroupId(vendorGroupId: string): Promise<string | null> {
  const supabase = createClient(true);
  const { data } = await supabase
    .from('vendor_groups')
    .select('line_group_id')
    .eq('id', vendorGroupId)
    .single();
  return data?.line_group_id || null;
}

function buildFlexMessage(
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
  };

  const priorityColor = priority === 'critical' ? '#EF4444' : '#6B7280';
  const priorityLabel = PRIORITY_LABELS[priority as CasePriority] || priority;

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
  };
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
  };

  const label: Record<string, string> = {
    case_created: 'แจ้งซ่อมใหม่', case_assigned: 'ได้รับมอบหมาย',
    case_in_progress: 'เริ่มดำเนินการ', case_on_hold: 'พักเคส',
    case_resolved: 'ดำเนินการเสร็จสิ้น', case_closed: 'ปิดเคส',
    case_cancelled: 'ยกเลิกเคส', new_comment: 'ความคิดเห็นใหม่',
    new_attachment: 'แนบไฟล์ใหม่', sla_warning: '⚠️ SLA ใกล้ถึงกำหนด',
    sla_breached: '🚨 เกิน SLA แล้ว', confirmation_requested: 'รอยืนยันการแก้ไข',
  };

  const priorityEmoji: Record<string, string> = { low: '🟢', critical: '🔴' };
  const priorityLabel = PRIORITY_LABELS[priority as CasePriority] || priority;

  let msg = `${emoji[event] || ''} ${label[event] || event}\n\n`;
  msg += `📋 เคส: ${caseNo}\n📝 ${title}\n`;
  msg += `${priorityEmoji[priority] || ''} ความเร่งด่วน: ${priorityLabel}\n`;
  if (assetCode) msg += `💻 อุปกรณ์: ${assetCode}\n`;
  if (detailUrl) msg += `\n🔗 ดูรายละเอียด: ${detailUrl}\n`;
  return msg;
}

export async function notifyCaseEvent(
  caseId: string,
  event: LineNotifyEvent
): Promise<{ sent: boolean; reason?: string }> {
  try {
    const supabase = createClient(true);

    const { data: caseData } = await supabase
      .from('repair_cases')
      .select(`
        case_no, title, priority,
        asset:asset_id (
          asset_code,
          vendor:vendor_id ( group_id )
        )
      `)
      .eq('id', caseId)
      .single();

    if (!caseData) return { sent: false, reason: 'Case not found' };

    const vendor = (caseData.asset as any)?.vendor;
    if (!vendor?.group_id) return { sent: false, reason: 'No vendor group' };

    const enabled = await isEventEnabled(vendor.group_id, event);
    if (!enabled) return { sent: false, reason: `Event ${event} disabled` };

    const lineGroupId = await getLineGroupId(vendor.group_id);
    if (!lineGroupId) return { sent: false, reason: 'No LINE group configured' };

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://repair-helpdesk.vercel.app';
    const message = buildMessage(
      event, caseData.case_no, caseData.title, caseData.priority,
      (caseData.asset as any)?.asset_code, `${appUrl}/cases/${caseId}`
    );

    const sent = await pushToGroup(lineGroupId, message);
    return { sent, reason: sent ? undefined : 'LINE push failed' };
  } catch (err: any) {
    console.error('[NOTIFY] Error:', err?.message || err);
    return { sent: false, reason: err?.message };
  }
}

/**
 * Send a combined notification for bulk case creation.
 * All cases from the same vendor group are grouped into one message.
 */
export async function notifyBulkCaseCreated(
  caseIds: string[]
): Promise<{ sent: boolean; reason?: string }> {
  try {
    if (!caseIds.length) return { sent: false, reason: 'No case IDs' };

    const supabase = createClient(true);

    const { data: cases } = await supabase
      .from('repair_cases')
      .select(`
        id, case_no, title, priority,
        asset:asset_id (
          asset_code,
          vendor:vendor_id ( group_id )
        )
      `)
      .in('id', caseIds);

    if (!cases?.length) return { sent: false, reason: 'No cases found' };

    // Group by vendor group
    const groupMap = new Map<string, { lineGroupId: string; cases: typeof cases }>();
    for (const c of cases) {
      const vendor = (c.asset as any)?.vendor;
      const groupId = vendor?.group_id;
      if (!groupId) continue;

      const enabled = await isEventEnabled(groupId, 'case_created');
      if (!enabled) continue;

      const lineGroupId = await getLineGroupId(groupId);
      if (!lineGroupId) continue;

      if (!groupMap.has(groupId)) {
        groupMap.set(groupId, { lineGroupId, cases: [] });
      }
      groupMap.get(groupId)!.cases.push(c);
    }

    if (groupMap.size === 0) return { sent: false, reason: 'No LINE groups to notify' };

    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://repair-helpdesk.vercel.app';
    let allSent = true;

    for (const [, group] of groupMap) {
      const count = group.cases.length;
      let msg = `🆕 แจ้งซ่อมใหม่ ${count} รายการ\n\n`;

      for (const c of group.cases) {
        const priorityEmoji: Record<string, string> = { low: '🟢', critical: '🔴' };
        const priorityLabel = PRIORITY_LABELS[c.priority as CasePriority] || c.priority;
        msg += `📋 ${c.case_no} — ${c.title}\n`;
        msg += `   ${priorityEmoji[c.priority] || ''} ${priorityLabel}`;
        if ((c.asset as any)?.asset_code) msg += ` | 💻 ${(c.asset as any).asset_code}`;
        msg += `\n   🔗 ${appUrl}/cases/${c.id}\n\n`;
      }

      const sent = await pushToGroup(group.lineGroupId, msg.trim());
      if (!sent) allSent = false;
    }

    return { sent: allSent };
  } catch (err: any) {
    console.error('[NOTIFY BULK] Error:', err?.message || err);
    return { sent: false, reason: err?.message };
  }
}
