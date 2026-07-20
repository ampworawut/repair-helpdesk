import { NextRequest, NextResponse } from 'next/server';
import { validateSignature, downloadLineImage, getVendorGroupByLineId, pushToGroup } from '@/lib/line';
import { createClient } from '@/lib/supabase-server';
import { compressImageServer } from '@/lib/compress-server';
import { uploadToS3 } from '@/lib/s3';

// Types for webhook event (matching LINE API shape)
interface LineEvent {
  type: string;
  replyToken?: string;
  source: {
    type: 'user' | 'group' | 'room';
    userId?: string;
    groupId?: string;
    roomId?: string;
  };
  message?: {
    type: string;
    id: string;
    text?: string;
  };
  timestamp: number;
}

export async function POST(request: NextRequest) {
  const body = await request.text();
  const signature = request.headers.get('x-line-signature');

  // Fail-closed: a missing signature header is never a valid request.
  if (!signature) {
    return NextResponse.json({ error: 'Missing signature' }, { status: 401 });
  }

  // Fail-closed: if the secret is not configured we refuse to process, so the
  // webhook never silently accepts unauthenticated requests in a misconfigured
  // deploy / preview env / restart race.
  const secret = process.env.LINE_CHANNEL_SECRET;
  if (!secret) {
    console.error('[LINE webhook] LINE_CHANNEL_SECRET is not set; refusing to process webhook');
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 500 });
  }

  if (!validateSignature(body, secret, signature)) {
    console.warn('[LINE webhook] Invalid signature');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const events: LineEvent[] = JSON.parse(body).events || [];

  for (const event of events) {
    try {
      // Log the event for detection purposes
      await logWebhookEvent(event);
      await handleEvent(event);
    } catch (err) {
      console.error('[LINE webhook] Event error:', err);
    }
  }

  return NextResponse.json({ ok: true });
}

async function handleEvent(event: LineEvent) {
  // Only handle group messages
  if (event.source.type !== 'group' || !event.source.groupId) return;
  if (!event.message) return;

  const lineGroupId = event.source.groupId;
  const vendorGroup = await getVendorGroupByLineId(lineGroupId);
  if (!vendorGroup) {
    // Not a registered helpdesk group - provide guidance
    if (event.message?.type === 'text') {
      await handleUnregisteredGroup(event, lineGroupId);
    }
    return;
  }

  if (event.message.type === 'text') {
    await handleTextMessage(event, vendorGroup);
  } else if (event.message.type === 'image') {
    await handleImageMessage(event, vendorGroup.id);
  }
}

async function handleTextMessage(
  event: LineEvent,
  vendorGroup: { id: string; name: string }
) {
  const text = event.message?.text?.trim() || '';
  const supabase = createClient(true);
  const lineGroupId = event.source.groupId!;

  // Case number lookup: detect patterns like REP-26-0005, #5, or just 0005
  let caseNo: string | null = null;
  const match = text.match(/(?:REP-(\d{2})-)?0*(\d{3,5})/i);
  if (match) {
    const yy = match[1] || String(new Date().getFullYear()).slice(-2);
    const num = match[2].padStart(4, '0');
    caseNo = `REP-${yy}-${num}`;
  } else if (/^REP-/i.test(text)) {
    caseNo = text.toUpperCase();
  }

  if (caseNo) {
    const { data: caseData } = await supabase
      .from('repair_cases')
      .select('case_no, title, status, priority')
      .eq('case_no', caseNo)
      .single();

    if (caseData) {
      const statusThai: Record<string, string> = {
        pending: 'รอตอบรับ',
        responded: 'รับเรื่องแล้ว',
        in_progress: 'ช่างเข้าดำเนินการ',
        on_hold: 'พักการดำเนินการ',
        resolved: 'ดำเนินการเสร็จสิ้น',
        closed: 'ปิดรายการ',
        cancelled: 'ยกเลิก',
      };
      const reply = [
        `📋 เคส: ${caseData.case_no}`,
        `📝 ${caseData.title}`,
        `📊 สถานะ: ${statusThai[caseData.status] || caseData.status}`,
        `⚡ ความเร่งด่วน: ${caseData.priority}`,
      ].join('\n');
      await pushToGroup(lineGroupId, reply);
    } else {
      await pushToGroup(lineGroupId, `❌ ไม่พบเคส "${caseNo}" ในระบบ`);
    }
  } else {
    // Help message
    await pushToGroup(
      lineGroupId,
      [
        'พิมพ์หมายเลขเคสเพื่อดูสถานะ เช่น "0005" หรือ "REP-26-0005"',
        '📸 ส่งรูปภาพเพื่อแนบกับเคสล่าสุดของกลุ่มนี้',
      ].join('\n')
    );
  }
}

async function logWebhookEvent(event: LineEvent) {
  const supabase = createClient(true);
  
  try {
    await supabase.from('line_webhook_logs').insert({
      event_type: event.type,
      group_id: event.source.groupId,
      user_id: event.source.userId,
      message_type: event.message?.type,
      message_text: event.message?.type === 'text' ? event.message.text : null,
      processed: false
    });
  } catch (err) {
    console.error('[LINE] Failed to log webhook event:', err);
  }
}

async function handleUnregisteredGroup(event: LineEvent, lineGroupId: string) {
  const text = event.message?.text?.trim().toLowerCase() || '';
  
  if (text === '/register' || text === 'register' || text === '/detect') {
    await sendMessage(
      lineGroupId,
      'Please use the dedicated detection endpoint for registration.\n' +
      'Add @repairdesk_bot to a new group and type /register there.'
    );
  } else {
    await sendMessage(
      lineGroupId,
      '🤖 This LINE group is not yet registered with RepairDesk.\n\n' +
      'To register this group:\n' +
      '1. Make sure @repairdesk_bot is added to this group\n' +
      '2. Type /register to start registration\n\n' +
      'Or contact your administrator to manually add this group ID:\n' +
      `Group ID: ${lineGroupId}`
    );
  }
}

async function sendMessage(lineGroupId: string, text: string) {
  try {
    const { pushToGroup } = await import('@/lib/line');
    await pushToGroup(lineGroupId, text);
  } catch (err) {
    console.error('[LINE] Failed to send message to unregistered group:', err);
  }
}

async function handleImageMessage(event: LineEvent, vendorGroupId: string) {
  const msgId = event.message?.id;
  if (!msgId || !event.source.groupId) return;

  const downloaded = await downloadLineImage(msgId);
  if (!downloaded) {
    await pushToGroup(event.source.groupId, '❌ ไม่สามารถดาวน์โหลดรูปได้ กรุณาลองใหม่');
    return;
  }

  const supabase = createClient(true);

  // Find the most recent case that's not closed/cancelled for THIS vendor group
  const { data: recentCase } = await supabase
    .from('repair_cases')
    .select('id, case_no, asset_id')
    .not('status', 'in', '(closed,cancelled)')
    .order('created_at', { ascending: false })
    .limit(1)
    .single();

  if (!recentCase) {
    await pushToGroup(event.source.groupId, '❌ ไม่พบเคสที่เปิดอยู่เพื่อแนบรูป');
    return;
  }

  // Verify the case belongs to this vendor group
  if (recentCase.asset_id) {
    const { data: assetData } = await supabase
      .from('assets')
      .select('vendor_id')
      .eq('id', recentCase.asset_id)
      .single();

    if (assetData) {
      const { data: vendorData } = await supabase
        .from('vendors')
        .select('group_id')
        .eq('id', (assetData as any).vendor_id)
        .single();

      if (!vendorData || (vendorData as any).group_id !== vendorGroupId) {
        await pushToGroup(event.source.groupId, '❌ ไม่พบเคสที่เปิดอยู่ของกลุ่มนี้เพื่อแนบรูป');
        return;
      }
    }
  }

  // Compress image before upload to S3
  const compressed = await compressImageServer(downloaded.buffer, downloaded.contentType);
  const ext = 'jpg';
  const fileName = `line-${msgId}.${ext}`;
  const filePath = `${recentCase.id}/${fileName}`;

  try {
    await uploadToS3(filePath, compressed, 'image/jpeg');
  } catch (uploadError) {
    console.error('[LINE] S3 upload error:', uploadError);
    await pushToGroup(event.source.groupId, '❌ อัปโหลดรูปไม่สำเร็จ');
    return;
  }

  // Log activity
  const { data: act } = await supabase.from('case_activity_log').insert({
    case_id: recentCase.id,
    user_id: null, // system action from LINE
    action: 'comment',
    metadata: { content: 'แนบรูปภาพจาก LINE' },
  }).select('id').single();

  // Record attachment with activity_id
  await supabase.from('case_attachments').insert({
    case_id: recentCase.id,
    file_path: filePath,
    file_name: fileName,
    file_size: compressed.length,
    activity_id: act?.id || null,
  });

  await pushToGroup(
    event.source.groupId,
    `📸 แนบรูปสำเร็จ → เคส ${recentCase.case_no}`
  );
}
