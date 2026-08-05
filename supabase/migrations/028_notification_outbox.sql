-- ============================================
-- 028_notification_outbox.sql
-- Transactional notification outbox.
--
-- Problem being solved: today, case-event notifications are fired
-- fire-and-forget from the browser (fetch('/api/notify').catch(()=>{}))
-- and case creation is a sequence of non-atomic client steps. If the user
-- closes the tab, the network drops, or LINE/SMTP is briefly down, the
-- notification is silently lost forever.
--
-- This table is the durable staging area. Case transitions (via the
-- record_case_event RPC in 029) insert a row in the SAME transaction as
-- the case update, so "the case moved" and "a notification is queued"
-- become atomic. A cron drain (app/api/cron/notify-drain) sends rows with
-- status='pending' and retries with exponential backoff.
--
-- Mirrors the pattern already used for SLA escalation (012/024): business
-- truth lives in Postgres, not in client code.
--
-- Idempotent. Additive only — no changes to existing tables.
-- ============================================

CREATE TABLE IF NOT EXISTS notification_outbox (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id         UUID REFERENCES repair_cases(id) ON DELETE CASCADE,
  -- LineNotifyEvent name (e.g. 'case_created','case_assigned','sla_warning').
  event           TEXT NOT NULL,
  -- Which channel this row targets. One row per (event, channel) so each
  -- can be retried independently.
  channel         TEXT NOT NULL CHECK (channel IN ('line','email')),
  -- Recipient refs + pre-built message body, resolved at enqueue time so
  -- the drain worker is stateless and never re-queries the case.
  payload         JSONB NOT NULL DEFAULT '{}'::JSONB,
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','sent','failed','dead')),
  attempts        INT  NOT NULL DEFAULT 0,
  max_attempts    INT  NOT NULL DEFAULT 5,
  last_error      TEXT,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at         TIMESTAMPTZ
);

-- Drain-worker scan: cheapest possible lookup of due pending rows.
CREATE INDEX IF NOT EXISTS idx_outbox_drain
  ON notification_outbox (next_attempt_at)
  WHERE status = 'pending';

-- Operational views (per-case history, retry monitoring).
CREATE INDEX IF NOT EXISTS idx_outbox_case ON notification_outbox(case_id);
CREATE INDEX IF NOT EXISTS idx_outbox_status_created ON notification_outbox(status, created_at);

-- updated_at-style trigger for sent_at / last_error edits.
CREATE TRIGGER trg_notification_outbox_updated
  BEFORE UPDATE ON notification_outbox FOR EACH ROW
  EXECUTE FUNCTION update_timestamp();

-- ============ RLS ============
-- The outbox is an internal system table: only the service role (drain
-- worker) and admins may read/write. No application user — including
-- vendor_staff / supervisor — needs direct access.
ALTER TABLE notification_outbox ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS outbox_admin_all ON notification_outbox;
CREATE POLICY outbox_admin_all ON notification_outbox
  FOR ALL USING (get_user_role() = 'admin');

-- Service role bypasses RLS entirely (supabase service_role key), so the
-- drain worker and record_case_event RPC need no policy of their own.
