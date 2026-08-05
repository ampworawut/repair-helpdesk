import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/db/client';
import { vendorGroups } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { validateSignature, pushToGroup } from '@/lib/line';

export async function POST(request: NextRequest) {
  const body = await request.text();
  const signature = request.headers.get('x-line-signature');

  // Fail-closed: a missing signature header is never a valid request.
  if (!signature) {
    return NextResponse.json({ error: 'Missing signature' }, { status: 401 });
  }

  // Fail-closed: if the secret is not configured we refuse to process.
  const secret = process.env.LINE_CHANNEL_SECRET;
  if (!secret) {
    console.error('[LINE detect] LINE_CHANNEL_SECRET is not set; refusing to process webhook');
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 500 });
  }

  if (!validateSignature(body, secret, signature)) {
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  const events = JSON.parse(body).events || [];

  for (const event of events) {
    try {
      await handleDetectionEvent(event);
    } catch (err) {
      console.error('[LINE detect] Event error:', err);
    }
  }

  return NextResponse.json({ ok: true });
}

async function handleDetectionEvent(event: any) {
  if (event.source.type !== 'group' || !event.source.groupId) return;
  if (!event.message || event.message.type !== 'text') return;

  const lineGroupId = event.source.groupId;
  const text = event.message.text.trim().toLowerCase();

  // Check if this group is already registered
  const existing = await db.select({ id: vendorGroups.id })
    .from(vendorGroups).where(eq(vendorGroups.lineGroupId, lineGroupId)).limit(1);

  if (existing.length > 0) {
    return; // already registered
  }

  if (text === '/register' || text === 'register' || text === '/detect') {
    await handleRegisterCommand(lineGroupId);
  } else if (text === '/help' || text === 'help') {
    await pushToGroup(lineGroupId,
      `🤖 RepairDesk LINE Bot Help\n\n` +
      `Available commands:\n` +
      `• /register - Register this group\n` +
      `• /help - Show this help\n\n` +
      `After registration:\n` +
      `• Type case numbers to check status\n` +
      `• Send images to attach to cases`
    );
  }
}

async function handleRegisterCommand(lineGroupId: string) {
  const groupName = `LINE Group ${lineGroupId.slice(-8)}`;

  try {
    await db.insert(vendorGroups).values({
      name: groupName,
      description: 'Auto-detected LINE group',
      lineGroupId,
      lineNotifyConfig: {
        case_created: true, case_assigned: true, case_in_progress: false,
        case_on_hold: false, case_resolved: true, case_closed: true,
        case_cancelled: false, new_comment: false, new_attachment: false,
        sla_warning: true, sla_breached: true, confirmation_requested: true,
      },
    });

    await pushToGroup(lineGroupId,
      `✅ Group registered successfully!\n` +
      `Group ID: ${lineGroupId}\n` +
      `Please complete setup in the admin panel:\n` +
      `1. Go to Admin → Vendor Groups\n` +
      `2. Find "${groupName}"\n` +
      `3. Update the name and configure notifications`
    );
  } catch (err) {
    console.error('[LINE] Registration failed:', err);
    await pushToGroup(lineGroupId, '❌ Registration failed. Please try again or contact admin.');
  }
}
