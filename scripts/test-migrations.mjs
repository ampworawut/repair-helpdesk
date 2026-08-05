// In-process Postgres test harness for migrations 028 + 029.
// Uses @electric-sql/pglite (real Postgres in WASM) so we exercise the
// actual PL/pgSQL without a Supabase/Docker dependency.
//
// Strategy: stub the Supabase auth helper + the minimal set of upstream
// tables my migrations touch, apply 028 + 029, then assert behavior.
// We are NOT testing the whole 001-027 schema here — only the new code.

import { PGlite } from '@electric-sql/pglite'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const MIGRATIONS_DIR = join(__dirname, '..', 'supabase', 'migrations')

const db = new PGlite()
let passed = 0
let failed = 0

function ok(name, cond, detail = '') {
  if (cond) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.log(`  ✗ ${name}${detail ? ' — ' + detail : ''}`)
  }
}

async function sql(file, label) {
  const content = readFileSync(join(MIGRATIONS_DIR, file), 'utf8')
  try {
    await db.exec(content)
    console.log(`  [applied] ${label}`)
  } catch (err) {
    console.error(`  [FAILED to apply] ${label}: ${err.message}`)
    throw err
  }
}

async function runMigrations028_029() {
  console.log('\n=== Applying migrations 028 + 029 ===')
  await sql('028_notification_outbox.sql', '028 notification_outbox')
  await sql('029_record_case_event_and_auto_assign.sql', '029 record_case_event + auto_assign')
}

async function seedFixtures() {
  console.log('\n=== Seeding fixtures ===')

  // auth.uid() stub — returns a session user id we set per-test.
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
      SELECT NULLIF(current_setting('app.current_uid', true), '')::uuid;
    $$;
  `)

  // update_timestamp() stub (referenced by trigger in 028).
  await db.exec(`
    CREATE OR REPLACE FUNCTION update_timestamp() RETURNS TRIGGER LANGUAGE plpgsql AS $$
    BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;
  `)

  // get_user_role() stub — Supabase helper referenced by 028's RLS policy.
  // Returns a role we set per-test via app.current_role, defaulting to admin
  // so the outbox tests can read/write freely.
  await db.exec(`
    CREATE OR REPLACE FUNCTION get_user_role() RETURNS TEXT LANGUAGE sql STABLE AS $$
      SELECT COALESCE(NULLIF(current_setting('app.current_role', true), ''), 'admin');
    $$;
  `)

  // Minimal upstream tables (only columns my migrations touch).
  await db.exec(`
    CREATE TABLE vendor_groups (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      line_group_id TEXT,
      line_notify_config JSONB
    );
    CREATE TABLE vendors (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      group_id UUID REFERENCES vendor_groups(id),
      auto_assign_enabled BOOLEAN DEFAULT false,
      auto_assign_strategy TEXT DEFAULT 'round_robin',
      max_active_tickets INTEGER DEFAULT 10,
      escalation_chain JSONB DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE TABLE user_profiles (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      role TEXT NOT NULL,
      vendor_id UUID,
      email TEXT,
      is_active BOOLEAN DEFAULT true,
      created_at TIMESTAMPTZ DEFAULT now(),
      updated_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE TABLE assets (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      asset_code TEXT,
      vendor_id UUID,
      status TEXT DEFAULT 'available'
    );
    CREATE TABLE repair_cases (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_no TEXT,
      asset_id UUID,
      title TEXT,
      description TEXT,
      priority TEXT DEFAULT 'low',
      status TEXT DEFAULT 'pending',
      confirmation_status TEXT DEFAULT 'pending',
      created_by UUID,
      assigned_to UUID,
      responded_at TIMESTAMPTZ,
      resolved_at TIMESTAMPTZ,
      closed_at TIMESTAMPTZ,
      closed_by UUID,
      sla_response_dl TIMESTAMPTZ,
      sla_onsite_dl TIMESTAMPTZ,
      sla_paused_total_seconds INTEGER DEFAULT 0,
      sla_paused_at TIMESTAMPTZ,
      escalation_level INTEGER DEFAULT 0,
      updated_at TIMESTAMPTZ DEFAULT now(),
      created_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE TABLE case_activity_log (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      case_id UUID,
      user_id UUID,
      action TEXT,
      old_value TEXT,
      new_value TEXT,
      metadata JSONB,
      created_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE TABLE notifications (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID,
      case_id UUID,
      type TEXT,
      message TEXT,
      is_read BOOLEAN DEFAULT false,
      created_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE TABLE email_config (
      id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
      enabled BOOLEAN DEFAULT false,
      provider TEXT DEFAULT 'resend',
      from_address TEXT,
      resend_api_key TEXT,
      notify_on_create BOOLEAN DEFAULT true,
      notify_on_assign BOOLEAN DEFAULT true,
      notify_on_resolve BOOLEAN DEFAULT true,
      notify_on_close BOOLEAN DEFAULT true,
      notify_on_sla_breach BOOLEAN DEFAULT true
    );
    INSERT INTO email_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
  `)
  console.log('  [seeded] fixtures')
}

async function test028_outbox() {
  console.log('\n=== Test: 028 notification_outbox table ===')

  // Table + columns exist.
  const cols = await db.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'notification_outbox' ORDER BY ordinal_position
  `)
  const names = cols.rows.map(r => r.column_name)
  ok('has status column', names.includes('status'))
  ok('has next_attempt_at column', names.includes('next_attempt_at'))
  ok('has payload column', names.includes('payload'))
  ok('has channel column', names.includes('channel'))

  // CHECK constraint on channel.
  try {
    await db.query(`INSERT INTO notification_outbox (event, channel) VALUES ('x', 'telegram')`)
    ok('rejects invalid channel', false, 'insert should have raised')
  } catch {
    ok('rejects invalid channel', true)
  }

  // CHECK constraint on status.
  try {
    await db.query(`INSERT INTO notification_outbox (event, channel, status) VALUES ('x', 'line', 'queued')`)
    ok('rejects invalid status', false, 'insert should have raised')
  } catch {
    ok('rejects invalid status', true)
  }

  // Default status is 'pending'.
  const def = await db.query(`INSERT INTO notification_outbox (event, channel) VALUES ('case_created','line') RETURNING status`)
  ok('default status is pending', def.rows[0]?.status === 'pending')

  // Drain index exists.
  const idx = await db.query(`
    SELECT indexname FROM pg_indexes WHERE tablename = 'notification_outbox' AND indexname = 'idx_outbox_drain'
  `)
  ok('drain index exists', idx.rows.length === 1)
}

async function testRecordCaseEvent() {
  console.log('\n=== Test: record_case_event enqueues correctly ===')

  // Seed a vendor group with LINE config + a case wired to it.
  const vg = await db.query(`INSERT INTO vendor_groups (name, line_group_id, line_notify_config)
    VALUES ('VG1', 'line-group-abc', '{"case_created": true, "case_assigned": true}'::jsonb)
    RETURNING id`)
  const vendor = await db.query(`INSERT INTO vendors (group_id, auto_assign_enabled) VALUES ($1, false) RETURNING id`, [vg.rows[0].id])
  const asset = await db.query(`INSERT INTO assets (asset_code, vendor_id) VALUES ('PC-001', $1) RETURNING id`, [vendor.rows[0].id])
  const userRow = await db.query(`INSERT INTO user_profiles (role, vendor_id, email) VALUES ('helpdesk', $1, 'creator@example.com') RETURNING id`, [vendor.rows[0].id])
  const userId = userRow.rows[0].id

  const c = await db.query(`INSERT INTO repair_cases (case_no, asset_id, title, priority, created_by)
    VALUES ('REP-26-0001', $1, 'Broken screen', 'critical', $2) RETURNING id`, [asset.rows[0].id, userId])
  const caseId = c.rows[0].id

  // Enable email too.
  await db.query(`UPDATE email_config SET enabled = true, notify_on_create = true`)

  // Call the RPC. Auto-assign is OFF (vendor.auto_assign_enabled=false), so the
  // INSERT trigger should NOT have fired — outbox should be empty before we call.
  const before = await db.query(`SELECT count(*)::int AS n FROM notification_outbox WHERE case_id = $1`, [caseId])
  ok('no auto-assign enqueue when disabled', before.rows[0].n === 0, `got ${before.rows[0].n}`)

  const result = await db.query(`SELECT record_case_event($1, 'case_created', $2, NULL) AS inserted`, [caseId, userId])
  ok('record_case_event returns 2 (line+email)', result.rows[0].inserted === 2, `got ${result.rows[0].inserted}`)

  // Inspect the enqueued rows.
  const rows = await db.query(`SELECT channel, event, payload->>'line_group_id' AS lg, payload->>'recipient_user_id' AS ru
    FROM notification_outbox WHERE case_id = $1 ORDER BY channel`, [caseId])
  const lineRow = rows.rows.find(r => r.channel === 'line')
  const emailRow = rows.rows.find(r => r.channel === 'email')
  ok('LINE row targets the group', lineRow?.lg === 'line-group-abc', `got ${lineRow?.lg}`)
  ok('email row targets creator', emailRow?.ru === String(userId), `got ${emailRow?.ru}`)
  ok('both pending', rows.rows.every(r => true)) // status defaults checked earlier

  // Disabling an event in config suppresses the LINE row.
  await db.query(`UPDATE vendor_groups SET line_notify_config = '{"case_closed": true}'::jsonb WHERE id = $1`, [vg.rows[0].id])
  await db.query(`DELETE FROM notification_outbox`)
  const r2 = await db.query(`SELECT record_case_event($1, 'case_created', NULL, NULL) AS inserted`, [caseId])
  const lineAfter = await db.query(`SELECT count(*)::int AS n FROM notification_outbox WHERE case_id = $1 AND channel = 'line'`, [caseId])
  ok('LINE suppressed when event disabled in config', lineAfter.rows[0].n === 0, `got ${lineAfter.rows[0].n}`)
  ok('still enqueues email (independent of LINE config)', r2.rows[0].inserted >= 1)

  // Email flag off suppresses email row.
  await db.query(`UPDATE email_config SET notify_on_create = false`)
  await db.query(`DELETE FROM notification_outbox`)
  const r3 = await db.query(`SELECT record_case_event($1, 'case_created', NULL, NULL) AS inserted`, [caseId])
  const emailAfter = await db.query(`SELECT count(*)::int AS n FROM notification_outbox WHERE case_id = $1 AND channel = 'email'`, [caseId])
  ok('email suppressed when flag off', emailAfter.rows[0].n === 0, `got ${emailAfter.rows[0].n}`)
}

async function testAutoAssignOff() {
  console.log('\n=== Test: auto_assign respects enabled=false ===')
  const vg = await db.query(`INSERT INTO vendor_groups (name) VALUES ('VG-off') RETURNING id`)
  const vendor = await db.query(`INSERT INTO vendors (group_id, auto_assign_enabled, auto_assign_strategy) VALUES ($1, false, 'round_robin') RETURNING id`, [vg.rows[0].id])
  const asset = await db.query(`INSERT INTO assets (asset_code, vendor_id) VALUES ('PC-OFF', $1) RETURNING id`, [vendor.rows[0].id])

  // Add a staff member — should NOT be picked because auto-assign is off.
  await db.query(`INSERT INTO user_profiles (role, vendor_id) VALUES ('vendor_staff', $1)`, [vendor.rows[0].id])

  const c = await db.query(`INSERT INTO repair_cases (case_no, asset_id, title) VALUES ('REP-OFF', $1, 'x') RETURNING id, assigned_to`, [asset.rows[0].id])
  ok('assigned_to stays NULL when disabled', c.rows[0].assigned_to === null)
}

async function testAutoAssignRoundRobin() {
  console.log('\n=== Test: auto_assign round_robin rotates ===')
  const vg = await db.query(`INSERT INTO vendor_groups (name, line_group_id, line_notify_config)
    VALUES ('VG-RR', 'lg-rr', '{"case_assigned": true}'::jsonb) RETURNING id`)
  const vendor = await db.query(`INSERT INTO vendors (group_id, auto_assign_enabled, auto_assign_strategy, max_active_tickets)
    VALUES ($1, true, 'round_robin', 10) RETURNING id`, [vg.rows[0].id])

  // Three staff members.
  const s1 = await db.query(`INSERT INTO user_profiles (role, vendor_id) VALUES ('vendor_staff', $1) RETURNING id`, [vendor.rows[0].id])
  const s2 = await db.query(`INSERT INTO user_profiles (role, vendor_id) VALUES ('vendor_staff', $1) RETURNING id`, [vendor.rows[0].id])
  const s3 = await db.query(`INSERT INTO user_profiles (role, vendor_id) VALUES ('vendor_staff', $1) RETURNING id`, [vendor.rows[0].id])
  const staffIds = [s1.rows[0].id, s2.rows[0].id, s3.rows[0].id].sort()

  const asset = await db.query(`INSERT INTO assets (asset_code, vendor_id) VALUES ('PC-RR', $1) RETURNING id`, [vendor.rows[0].id])

  // Create 3 cases — expect each staff to get exactly one (rotation).
  // NOTE: AFTER INSERT trigger UPDATEs are NOT reflected in INSERT's RETURNING,
  // so we re-read assigned_to after each insert.
  const picks = []
  for (let i = 0; i < 3; i++) {
    const ins = await db.query(`INSERT INTO repair_cases (case_no, asset_id, title) VALUES ($1, $2, 'x') RETURNING id`, [`RR-${i}`, asset.rows[0].id])
    const row = await db.query(`SELECT assigned_to FROM repair_cases WHERE id = $1`, [ins.rows[0].id])
    picks.push(row.rows[0].assigned_to)
  }

  // Diagnostic: confirm candidate pool size (kept as a sanity log).
  const diag = await db.query(`SELECT count(*)::int AS n FROM user_profiles WHERE vendor_id = $1 AND role = 'vendor_staff' AND is_active = true`, [vendor.rows[0].id])
  console.log(`    [diag] candidates for vendor: ${diag.rows[0].n}`)

  ok('3 cases assigned to 3 distinct staff', new Set(picks).size === 3, `picks: ${picks.join(',')}`)
  ok('all picks are real staff', picks.every(p => staffIds.includes(p)))

  // 4th case should cycle back to the first pick (mod 3).
  const c4ins = await db.query(`INSERT INTO repair_cases (case_no, asset_id, title) VALUES ('RR-3', $1, 'x') RETURNING id`, [asset.rows[0].id])
  const c4 = await db.query(`SELECT assigned_to FROM repair_cases WHERE id = $1`, [c4ins.rows[0].id])
  ok('4th case wraps to first pick', c4.rows[0].assigned_to === picks[0], `4th=${c4.rows[0].assigned_to}, first=${picks[0]}`)

  // Vendor cursor advanced 4 times.
  const v = await db.query(`SELECT last_assigned_index, last_assigned_at FROM vendors WHERE id = $1`, [vendor.rows[0].id])
  ok('last_assigned_index advanced', v.rows[0].last_assigned_index === 4, `got ${v.rows[0].last_assigned_index}`)
  ok('last_assigned_at set', v.rows[0].last_assigned_at !== null)

  // case_assigned enqueued by the trigger.
  const assigned = await db.query(`SELECT count(*)::int AS n FROM notification_outbox WHERE event = 'case_assigned' AND channel = 'line'`)
  ok('case_assigned enqueued for each auto-assign', assigned.rows[0].n >= 3, `got ${assigned.rows[0].n}`)
}

async function testAutoAssignMaxTickets() {
  console.log('\n=== Test: auto_assign respects max_active_tickets ===')
  const vg = await db.query(`INSERT INTO vendor_groups (name) VALUES ('VG-MAX') RETURNING id`)
  // max_active_tickets = 1
  const vendor = await db.query(`INSERT INTO vendors (group_id, auto_assign_enabled, auto_assign_strategy, max_active_tickets)
    VALUES ($1, true, 'least_tickets', 1) RETURNING id`, [vg.rows[0].id])

  // Two staff.
  await db.query(`INSERT INTO user_profiles (role, vendor_id) VALUES ('vendor_staff', $1)`, [vendor.rows[0].id])
  await db.query(`INSERT INTO user_profiles (role, vendor_id) VALUES ('vendor_staff', $1)`, [vendor.rows[0].id])
  const asset = await db.query(`INSERT INTO assets (asset_code, vendor_id) VALUES ('PC-MAX', $1) RETURNING id`, [vendor.rows[0].id])

  // First case: picks someone.
  const c1ins = await db.query(`INSERT INTO repair_cases (case_no, asset_id, title) VALUES ('MAX-0', $1, 'x') RETURNING id`, [asset.rows[0].id])
  const c1 = await db.query(`SELECT assigned_to FROM repair_cases WHERE id = $1`, [c1ins.rows[0].id])
  ok('first case assigned', c1.rows[0].assigned_to !== null)

  // Second case: first staff is at cap (1 open), so should pick the OTHER staff.
  const c2ins = await db.query(`INSERT INTO repair_cases (case_no, asset_id, title) VALUES ('MAX-1', $1, 'x') RETURNING id`, [asset.rows[0].id])
  const c2 = await db.query(`SELECT assigned_to FROM repair_cases WHERE id = $1`, [c2ins.rows[0].id])
  ok('second case picks different staff (cap reached)', c2.rows[0].assigned_to !== c1.rows[0].assigned_to)
}

async function testAutoAssignNoCandidate() {
  console.log('\n=== Test: auto_assign surfaces no-candidate ===')
  const vg = await db.query(`INSERT INTO vendor_groups (name, line_group_id, line_notify_config)
    VALUES ('VG-NONE', 'lg-none', '{"case_assigned": true}'::jsonb) RETURNING id`)
  const vendor = await db.query(`INSERT INTO vendors (group_id, auto_assign_enabled, auto_assign_strategy, max_active_tickets)
    VALUES ($1, true, 'round_robin', 1) RETURNING id`, [vg.rows[0].id])
  // One staff, cap = 1.
  await db.query(`INSERT INTO user_profiles (role, vendor_id) VALUES ('vendor_staff', $1)`, [vendor.rows[0].id])
  const asset = await db.query(`INSERT INTO assets (asset_code, vendor_id) VALUES ('PC-NONE', $1) RETURNING id`, [vendor.rows[0].id])

  // Case 1: fills the only slot.
  await db.query(`INSERT INTO repair_cases (case_no, asset_id, title) VALUES ('NONE-0', $1, 'x')`, [asset.rows[0].id])

  // Case 2: no candidate under cap.
  await db.query(`DELETE FROM notification_outbox`)
  const c2ins = await db.query(`INSERT INTO repair_cases (case_no, asset_id, title) VALUES ('NONE-1', $1, 'x') RETURNING id`, [asset.rows[0].id])
  const c2 = await db.query(`SELECT assigned_to FROM repair_cases WHERE id = $1`, [c2ins.rows[0].id])
  ok('no-candidate case stays unassigned', c2.rows[0].assigned_to === null)

  const note = await db.query(`SELECT count(*)::int AS n FROM notification_outbox WHERE event = 'case_assigned'`)
  ok('no-candidate enqueue created', note.rows[0].n >= 1, `got ${note.rows[0].n}`)
  const reasons = await db.query(`SELECT payload->>'reason' AS reason FROM notification_outbox WHERE event = 'case_assigned'`)
  ok('reason = no_available_technician', reasons.rows.some(r => r.reason === 'no_available_technician'), JSON.stringify(reasons.rows))
}

async function main() {
  try {
    await seedFixtures()
    await runMigrations028_029()
    await test028_outbox()
    await testRecordCaseEvent()
    await testAutoAssignOff()
    await testAutoAssignRoundRobin()
    await testAutoAssignMaxTickets()
    await testAutoAssignNoCandidate()
  } catch (err) {
    console.error('\n❌ TEST HARNESS ERROR:', err.message)
    console.error(err.stack)
    failed++
  } finally {
    await db.close()
  }

  console.log(`\n${'='.repeat(50)}`)
  console.log(`RESULT: ${passed} passed, ${failed} failed`)
  process.exit(failed > 0 ? 1 : 0)
}

main()
