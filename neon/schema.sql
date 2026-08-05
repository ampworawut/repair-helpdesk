-- ============================================
-- schema.sql — RepairDesk consolidated schema for Neon (Postgres 17)
-- ============================================
-- Migrates the database layer off Supabase. Consolidates the 30 Supabase
-- migrations (001–029 + 20260508*) into one coherent schema, with these
-- changes for the Supabase → Neon move:
--
--   • DROPPED: all RLS policies, ENABLE ROW LEVEL SECURITY, CREATE POLICY.
--     Row-level access is now enforced in application code (Drizzle layer),
--     not in the DB. This is a deliberate security tradeoff of the migration.
--   • DROPPED: every auth.uid() / auth.role() / auth.schema reference.
--   • REPLACED: the Supabase auth.uid() helper with current_app_user_id(),
--     backed by current_setting('app.user_id', true). The Next.js app sets
--     this per-request via SET LOCAL so triggers/RPCs can attribute actions
--     to the acting user.
--   • auth.users(id) FKs → plain UUID columns (no FK). Auth.js owns users;
--     the FK can be re-added once the users table exists in this DB.
--   • FIXED: notification_outbox had a stray trg_notification_outbox_updated
--     trigger calling update_timestamp() (sets updated_at) but the table has
--     no updated_at column — would fail on first UPDATE. Trigger removed.
--
-- This file is idempotent-ish (CREATE OR REPLACE / IF NOT EXISTS throughout)
-- and meant to run against a FRESH Neon database. For data migration from the
-- existing Supabase DB, see neon/migrate-data.sql (Stage 2).
-- ============================================

-- Required extension for gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============ Helper: per-request current user ============
-- Replaces Supabase's auth.uid(). The app issues
--   SET LOCAL app.user_id = '<uuid>';
-- at the start of each transaction (Drizzle middleware). Functions/triggers
-- read the acting user from here. Returns NULL when unset (system actions).
-- NOTE: defined early because many later functions reference it, but it does
-- NOT itself reference any table, so it's safe to create here.
CREATE OR REPLACE FUNCTION current_app_user_id()
RETURNS UUID
LANGUAGE sql STABLE
AS $$
  SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
$$;

-- ============ Helper: update_timestamp trigger fn ============
CREATE OR REPLACE FUNCTION update_timestamp()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ============ Singleton: sla_config ============
CREATE TABLE IF NOT EXISTS sla_config (
  id              INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  response_hours  NUMERIC(5,2) NOT NULL DEFAULT 4,
  onsite_hours    NUMERIC(5,2) NOT NULL DEFAULT 18,
  work_start_hour INTEGER NOT NULL DEFAULT 8,
  work_start_min  INTEGER NOT NULL DEFAULT 30,
  work_end_hour   INTEGER NOT NULL DEFAULT 17,
  work_end_min    INTEGER NOT NULL DEFAULT 30,
  updated_at      TIMESTAMPTZ DEFAULT now(),
  updated_by      UUID
);
INSERT INTO sla_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ============ Singleton: email_config ============
CREATE TABLE IF NOT EXISTS email_config (
  id                  INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled             BOOLEAN NOT NULL DEFAULT false,
  provider            TEXT NOT NULL DEFAULT 'resend',
  from_address        TEXT NOT NULL DEFAULT 'RepairDesk <noreply@repairdesk.app>',
  resend_api_key      TEXT DEFAULT '',
  smtp_host           TEXT DEFAULT '',
  smtp_port           INTEGER DEFAULT 587,
  smtp_user           TEXT DEFAULT '',
  smtp_pass           TEXT DEFAULT '',
  notify_on_create    BOOLEAN NOT NULL DEFAULT true,
  notify_on_assign    BOOLEAN NOT NULL DEFAULT true,
  notify_on_resolve   BOOLEAN NOT NULL DEFAULT true,
  notify_on_close     BOOLEAN NOT NULL DEFAULT true,
  notify_on_sla_breach BOOLEAN NOT NULL DEFAULT true,
  updated_at          TIMESTAMPTZ DEFAULT now(),
  updated_by          UUID
);
INSERT INTO email_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ============ case_number_seq (atomic case_no allocator) ============
CREATE TABLE IF NOT EXISTS case_number_seq (
  year_prefix TEXT PRIMARY KEY,
  last_number INTEGER NOT NULL DEFAULT 0
);

-- ============ users (Auth.js identity store) ============
-- Holds the credentials identity only: email + bcrypt password hash.
-- App-level fields (display_name, role, vendor_id, ...) live in
-- user_profiles, whose id REFERENCES users(id) ON DELETE CASCADE so deleting
-- a user removes their profile automatically.
CREATE TABLE IF NOT EXISTS users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email           TEXT NOT NULL UNIQUE,
  password_hash   TEXT NOT NULL,
  email_verified  TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- ============ holidays ============
CREATE TABLE IF NOT EXISTS holidays (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  date       DATE NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now(),
  created_by UUID
);
CREATE INDEX IF NOT EXISTS idx_holidays_date ON holidays(date);

-- ============ vendor_groups ============
CREATE TABLE IF NOT EXISTS vendor_groups (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                TEXT NOT NULL,
  description         TEXT,
  created_at          TIMESTAMPTZ DEFAULT now(),
  updated_at          TIMESTAMPTZ DEFAULT now(),
  line_notify_config  JSONB DEFAULT '{
    "case_created": true, "case_assigned": true, "case_in_progress": false,
    "case_on_hold": false, "case_resolved": true, "case_closed": true,
    "case_cancelled": false, "new_comment": false, "new_attachment": false,
    "sla_warning": true, "sla_breached": true, "confirmation_requested": true
  }'::jsonb,
  line_group_id       TEXT
);
CREATE INDEX IF NOT EXISTS idx_vendor_groups_name ON vendor_groups(name);
CREATE INDEX IF NOT EXISTS idx_vendor_groups_line_group_id ON vendor_groups(line_group_id);
CREATE TRIGGER trg_vendor_groups_updated BEFORE UPDATE ON vendor_groups
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- ============ vendors ============
CREATE TABLE IF NOT EXISTS vendors (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                  TEXT NOT NULL,
  code                  TEXT UNIQUE,
  contact               TEXT,
  email                 TEXT,
  phone                 TEXT,
  is_active             BOOLEAN DEFAULT true,
  auto_assign_enabled   BOOLEAN DEFAULT false,
  max_active_tickets    INTEGER DEFAULT 10,
  auto_assign_strategy  TEXT DEFAULT 'round_robin'
                        CHECK (auto_assign_strategy IN ('round_robin','least_tickets','random')),
  escalation_chain      JSONB DEFAULT '[]'::jsonb,
  created_at            TIMESTAMPTZ DEFAULT now(),
  updated_at            TIMESTAMPTZ DEFAULT now(),
  group_id              UUID REFERENCES vendor_groups(id),
  vendor_type           TEXT DEFAULT 'company'
                        CHECK (vendor_type IN ('company','subsidiary','alias')),
  last_assigned_index   INTEGER NOT NULL DEFAULT 0,
  last_assigned_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_vendors_group ON vendors(group_id);
CREATE TRIGGER trg_vendors_updated BEFORE UPDATE ON vendors
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- ============ locations ============
CREATE TABLE IF NOT EXISTS locations (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL UNIQUE,
  building    TEXT,
  floor       TEXT,
  is_active   BOOLEAN DEFAULT true,
  sort_order  INTEGER DEFAULT 0,
  created_at  TIMESTAMPTZ DEFAULT now(),
  updated_at  TIMESTAMPTZ DEFAULT now()
);
CREATE TRIGGER trg_locations_updated BEFORE UPDATE ON locations
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- ============ user_profiles ============
-- id is the Auth.js user id (was auth.users(id) under Supabase). The FK to
-- users(id) ON DELETE CASCADE means deleting an auth user removes the profile.
CREATE TABLE IF NOT EXISTS user_profiles (
  id                UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  display_name      TEXT NOT NULL,
  role              TEXT NOT NULL DEFAULT 'helpdesk'
                      CHECK (role IN ('admin','supervisor','helpdesk','vendor_staff')),
  vendor_id         UUID REFERENCES vendors(id),
  email             TEXT,
  phone             TEXT,
  is_active         BOOLEAN DEFAULT true,
  created_at        TIMESTAMPTZ DEFAULT now(),
  updated_at        TIMESTAMPTZ DEFAULT now(),
  vendor_group_id   UUID REFERENCES vendor_groups(id)
);
CREATE INDEX IF NOT EXISTS idx_profiles_vendor_group ON user_profiles(vendor_group_id);
CREATE TRIGGER trg_profiles_updated BEFORE UPDATE ON user_profiles
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- ============ Helper: user role lookup (replaces Supabase get_user_role) ============
-- Defined here because it references user_profiles (created above) and
-- current_app_user_id() (defined near the top).
CREATE OR REPLACE FUNCTION get_user_role()
RETURNS TEXT
LANGUAGE sql STABLE
AS $$
  SELECT role FROM user_profiles WHERE id = current_app_user_id();
$$;

-- ============ Helper: user vendor_group lookup ============
CREATE OR REPLACE FUNCTION get_user_vendor_group()
RETURNS UUID
LANGUAGE sql STABLE
AS $$
  SELECT COALESCE(
    up.vendor_group_id,
    (SELECT v.group_id FROM vendors v WHERE v.id = up.vendor_id)
  )
  FROM user_profiles up
  WHERE up.id = current_app_user_id();
$$;

-- ============ vendor_staff_skills ============
CREATE TABLE IF NOT EXISTS vendor_staff_skills (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id    UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  skill       TEXT NOT NULL,
  created_at  TIMESTAMPTZ DEFAULT now(),
  UNIQUE(staff_id, skill)
);
CREATE INDEX IF NOT EXISTS idx_staff_skills_staff ON vendor_staff_skills(staff_id);
CREATE INDEX IF NOT EXISTS idx_staff_skills_skill ON vendor_staff_skills(skill);

-- ============ assets ============
CREATE TABLE IF NOT EXISTS assets (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_code      TEXT UNIQUE NOT NULL,
  serial_number   TEXT,
  model           TEXT,
  mac_lan         TEXT,
  mac_wlan        TEXT,
  vendor_id       UUID REFERENCES vendors(id),
  monthly_rent    DECIMAL(10,2),
  location        TEXT,
  assigned_to     TEXT,
  status          TEXT DEFAULT 'available'
                  CHECK (status IN ('available','in_use','pending','under_repair','retired')),
  description     TEXT,
  contract_start  DATE,
  contract_end    DATE,
  is_active       BOOLEAN DEFAULT true,
  created_at      TIMESTAMPTZ DEFAULT now(),
  updated_at      TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assets_vendor ON assets(vendor_id);
CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(status);
CREATE INDEX IF NOT EXISTS idx_assets_code  ON assets(asset_code);
CREATE TRIGGER trg_assets_updated BEFORE UPDATE ON assets
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- ============ ticket_templates ============
CREATE TABLE IF NOT EXISTS ticket_templates (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  title       TEXT NOT NULL,
  description TEXT,
  priority    TEXT DEFAULT 'low' CHECK (priority IN ('low','critical')),
  category    TEXT,
  is_active   BOOLEAN DEFAULT true,
  created_by  UUID,
  created_at  TIMESTAMPTZ DEFAULT now(),
  updated_at  TIMESTAMPTZ DEFAULT now()
);
CREATE TRIGGER trg_templates_updated BEFORE UPDATE ON ticket_templates
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- ============ repair_cases ============
CREATE TABLE IF NOT EXISTS repair_cases (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_no                 TEXT UNIQUE NOT NULL,
  asset_id                UUID REFERENCES assets(id),
  title                   TEXT NOT NULL,
  description             TEXT,
  priority                TEXT DEFAULT 'low'
                          CHECK (priority IN ('low','critical')),
  status                  TEXT DEFAULT 'pending'
                          CHECK (status IN ('pending','responded','in_progress','on_hold','resolved','closed','cancelled')),
  service_location        TEXT,
  created_by              UUID,
  assigned_to             UUID,
  responded_at            TIMESTAMPTZ,
  onsite_at               TIMESTAMPTZ,
  resolved_at             TIMESTAMPTZ,
  closed_at               TIMESTAMPTZ,
  closed_by               UUID,
  sla_response_dl         TIMESTAMPTZ,
  sla_onsite_dl           TIMESTAMPTZ,
  sla_paused_total_seconds INTEGER DEFAULT 0,
  sla_paused_at           TIMESTAMPTZ,
  escalation_level        INTEGER DEFAULT 0,
  confirmation_status     TEXT DEFAULT 'pending'
                          CHECK (confirmation_status IN ('pending','confirmed','rejected')),
  batch_id                UUID,
  owner_change_reason     TEXT,
  created_at              TIMESTAMPTZ DEFAULT now(),
  updated_at              TIMESTAMPTZ DEFAULT now(),
  sub_category            TEXT,
  category                TEXT
);
CREATE INDEX IF NOT EXISTS idx_cases_status          ON repair_cases(status);
CREATE INDEX IF NOT EXISTS idx_cases_priority        ON repair_cases(priority);
CREATE INDEX IF NOT EXISTS idx_cases_created_by      ON repair_cases(created_by);
CREATE INDEX IF NOT EXISTS idx_cases_assigned        ON repair_cases(assigned_to);
CREATE INDEX IF NOT EXISTS idx_cases_asset           ON repair_cases(asset_id);
CREATE INDEX IF NOT EXISTS idx_cases_sla_response    ON repair_cases(sla_response_dl) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_cases_sla_onsite      ON repair_cases(sla_onsite_dl)   WHERE status IN ('responded','in_progress');
CREATE INDEX IF NOT EXISTS idx_cases_batch           ON repair_cases(batch_id)        WHERE batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cases_escalation      ON repair_cases(escalation_level) WHERE escalation_level > 0;
CREATE INDEX IF NOT EXISTS idx_repair_cases_sub_category ON repair_cases(sub_category);
CREATE INDEX IF NOT EXISTS idx_repair_cases_category     ON repair_cases(category);
CREATE TRIGGER trg_cases_updated BEFORE UPDATE ON repair_cases
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- ============ case_activity_log ============
-- (must precede case_attachments because of the activity_id FK)
CREATE TABLE IF NOT EXISTS case_activity_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id     UUID REFERENCES repair_cases(id) ON DELETE CASCADE,
  user_id     UUID,
  action      TEXT NOT NULL,
  old_value   TEXT,
  new_value   TEXT,
  metadata    JSONB,
  created_at  TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_activity_case ON case_activity_log(case_id);

-- ============ case_attachments ============
CREATE TABLE IF NOT EXISTS case_attachments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id      UUID REFERENCES repair_cases(id) ON DELETE CASCADE,
  file_path    TEXT NOT NULL,
  file_name    TEXT NOT NULL,
  file_size    INTEGER,
  uploaded_by  UUID,
  created_at   TIMESTAMPTZ DEFAULT now(),
  activity_id  UUID REFERENCES case_activity_log(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_attachments_case    ON case_attachments(case_id);
CREATE INDEX IF NOT EXISTS idx_attachments_activity ON case_attachments(activity_id);

-- ============ ticket_comments ============
CREATE TABLE IF NOT EXISTS ticket_comments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id      UUID NOT NULL REFERENCES repair_cases(id) ON DELETE CASCADE,
  author_id    UUID NOT NULL,
  content      TEXT NOT NULL,
  is_internal  BOOLEAN DEFAULT false,
  created_at   TIMESTAMPTZ DEFAULT now(),
  updated_at   TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_comments_case         ON ticket_comments(case_id);
CREATE INDEX IF NOT EXISTS idx_comments_case_created ON ticket_comments(case_id, created_at);
CREATE TRIGGER trg_comments_updated BEFORE UPDATE ON ticket_comments
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- ============ notifications (in-app notification feed) ============
CREATE TABLE IF NOT EXISTS notifications (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID,
  case_id     UUID REFERENCES repair_cases(id) ON DELETE CASCADE,
  type        TEXT NOT NULL
              CHECK (type IN ('new_case','sla_warning','sla_breached','case_update','case_closed','owner_changed','technician_assigned','escalation','confirmation_required')),
  message     TEXT NOT NULL,
  is_read     BOOLEAN DEFAULT false,
  created_at  TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);

-- ============ line_webhook_logs ============
CREATE TABLE IF NOT EXISTS line_webhook_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type    TEXT NOT NULL,
  group_id      TEXT,
  user_id       TEXT,
  message_type  TEXT,
  message_text  TEXT,
  received_at   TIMESTAMPTZ DEFAULT now(),
  processed     BOOLEAN DEFAULT false
);
CREATE INDEX IF NOT EXISTS idx_line_webhook_logs_group_id    ON line_webhook_logs(group_id);
CREATE INDEX IF NOT EXISTS idx_line_webhook_logs_received_at ON line_webhook_logs(received_at);
CREATE INDEX IF NOT EXISTS idx_line_webhook_logs_processed   ON line_webhook_logs(processed);
COMMENT ON TABLE line_webhook_logs IS 'Stores LINE webhook events for group detection and debugging';
COMMENT ON COLUMN line_webhook_logs.group_id IS 'LINE group ID for detection purposes';
COMMENT ON COLUMN line_webhook_logs.processed IS 'Whether the event has been processed for group detection';

-- ============ admin_audit_log ============
CREATE TABLE IF NOT EXISTS admin_audit_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID,
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT,
  details     JSONB,
  ip_address  TEXT,
  created_at  TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_user    ON admin_audit_log(user_id);
CREATE INDEX IF NOT EXISTS idx_admin_audit_action   ON admin_audit_log(action);
CREATE INDEX IF NOT EXISTS idx_admin_audit_created  ON admin_audit_log(created_at);

-- ============ notification_outbox (transactional notification queue) ============
-- NOTE: deliberately NO update_timestamp trigger here (the original Supabase
-- migration 028 attached one, but the table has no updated_at column, so it
-- would raise on the first UPDATE). Bug fixed in this consolidated schema.
CREATE TABLE IF NOT EXISTS notification_outbox (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id         UUID REFERENCES repair_cases(id) ON DELETE CASCADE,
  event           TEXT NOT NULL,
  channel         TEXT NOT NULL CHECK (channel IN ('line','email')),
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','sent','failed','dead')),
  attempts        INTEGER NOT NULL DEFAULT 0,
  max_attempts    INTEGER NOT NULL DEFAULT 5,
  last_error      TEXT,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_outbox_drain          ON notification_outbox(next_attempt_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_outbox_case           ON notification_outbox(case_id);
CREATE INDEX IF NOT EXISTS idx_outbox_status_created ON notification_outbox(status, created_at);

-- ============================================
-- FUNCTIONS
-- ============================================

-- ============ Atomic case_no generator (018, replaces MAX-based 001) ============
CREATE OR REPLACE FUNCTION generate_case_no()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_year TEXT;
  v_next INTEGER;
BEGIN
  v_year := to_char(now(), 'YY');
  INSERT INTO case_number_seq (year_prefix, last_number) VALUES (v_year, 1)
    ON CONFLICT (year_prefix)
    DO UPDATE SET last_number = case_number_seq.last_number + 1
    RETURNING last_number INTO v_next;
  NEW.case_no := 'REP-' || v_year || '-' || lpad(v_next::text, 4, '0');
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_case_no BEFORE INSERT ON repair_cases
  FOR EACH ROW WHEN (NEW.case_no IS NULL)
  EXECUTE FUNCTION generate_case_no();

-- ============ Case state machine (021) ============
CREATE OR REPLACE FUNCTION valid_status_transition(old_status TEXT, new_status TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql IMMUTABLE
AS $$
BEGIN
  IF old_status = new_status THEN RETURN TRUE; END IF;
  CASE old_status
    WHEN 'pending'     THEN RETURN new_status IN ('responded','cancelled');
    WHEN 'responded'   THEN RETURN new_status IN ('in_progress','on_hold','cancelled');
    WHEN 'in_progress' THEN RETURN new_status IN ('resolved','on_hold','cancelled');
    WHEN 'on_hold'     THEN RETURN new_status IN ('in_progress','cancelled');
    WHEN 'resolved'    THEN RETURN new_status = 'closed';
    WHEN 'closed'      THEN RETURN FALSE;
    WHEN 'cancelled'   THEN RETURN FALSE;
    ELSE RETURN FALSE;
  END CASE;
END;
$$;

-- BEFORE UPDATE validator + computes sla_onsite_dl on entry to 'responded' (021 + 025)
CREATE OR REPLACE FUNCTION enforce_case_status_transition()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT valid_status_transition(OLD.status, NEW.status) THEN
      RAISE EXCEPTION 'Invalid case status transition: % -> %',
        COALESCE(OLD.status,'<null>'), COALESCE(NEW.status,'<null>')
        USING ERRCODE = 'check_violation';
    END IF;
    -- Compute onsite SLA deadline the first time a case is acknowledged.
    IF NEW.status = 'responded' AND OLD.status <> 'responded' AND NEW.sla_onsite_dl IS NULL THEN
      NEW.sla_onsite_dl := calc_onsite_deadline(now());
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- AFTER UPDATE auditor (021); uses current_app_user_id() instead of auth.uid()
CREATE OR REPLACE FUNCTION log_case_status_change()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO case_activity_log (case_id, user_id, action, old_value, new_value, metadata)
    VALUES (
      NEW.id,
      current_app_user_id(),
      'status_change',
      OLD.status, NEW.status,
      jsonb_build_object('old_status', OLD.status, 'new_status', NEW.status)
    );
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_case_status_transition BEFORE UPDATE ON repair_cases
  FOR EACH ROW EXECUTE FUNCTION enforce_case_status_transition();
CREATE TRIGGER trg_log_case_status_change AFTER UPDATE ON repair_cases
  FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION log_case_status_change();

-- ============ protect_profile_columns (020) ============
-- Blocks non-admin edits to sensitive user_profiles columns.
CREATE OR REPLACE FUNCTION protect_profile_columns()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
AS $$
BEGIN
  IF get_user_role() <> 'admin' THEN
    IF NEW.role      IS DISTINCT FROM OLD.role      THEN
      RAISE EXCEPTION 'Only admins can change user role' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.vendor_id IS DISTINCT FROM OLD.vendor_id THEN
      RAISE EXCEPTION 'Only admins can change vendor assignment' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.vendor_group_id IS DISTINCT FROM OLD.vendor_group_id THEN
      RAISE EXCEPTION 'Only admins can change vendor group' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Only admins can activate/deactivate users' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_protect_columns BEFORE UPDATE ON user_profiles
  FOR EACH ROW EXECUTE FUNCTION protect_profile_columns();

-- ============ Case access checks (009, 027) ============
-- Used by RPCs to authorize the current user against a case row.
CREATE OR REPLACE FUNCTION can_access_case(case_record repair_cases)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER STABLE
AS $$
DECLARE
  v_role        TEXT;
  v_vendor      UUID;
  v_group       UUID;
  v_case_group  UUID;
BEGIN
  v_role := get_user_role();
  IF v_role IN ('admin','supervisor') THEN RETURN TRUE; END IF;

  SELECT up.vendor_id, up.vendor_group_id INTO v_vendor, v_group
    FROM user_profiles up WHERE up.id = current_app_user_id();

  IF v_role = 'helpdesk' AND case_record.created_by = current_app_user_id() THEN
    RETURN TRUE;
  END IF;

  IF v_role = 'vendor_staff' THEN
    SELECT v.group_id INTO v_case_group
      FROM assets a JOIN vendors v ON v.id = a.vendor_id
      WHERE a.id = case_record.asset_id;
    RETURN COALESCE(v_group, v_case_group) IS NOT NULL
       AND (v_group = v_case_group OR v_vendor = (SELECT vendor_id FROM assets WHERE id = case_record.asset_id));
  END IF;

  RETURN FALSE;
END;
$$;

CREATE OR REPLACE FUNCTION can_access_case_id(p_case_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER STABLE
AS $$
DECLARE v_row repair_cases;
BEGIN
  SELECT * INTO v_row FROM repair_cases WHERE id = p_case_id;
  IF v_row.id IS NULL THEN RETURN FALSE; END IF;
  RETURN can_access_case(v_row);
END;
$$;

-- ============ SLA engine (024) — unchanged, all STABLE SECURITY DEFINER ============
CREATE OR REPLACE FUNCTION sla_is_holiday(d DATE)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXISTS (SELECT 1 FROM holidays WHERE date = d);
$$;

CREATE OR REPLACE FUNCTION sla_is_workday(ts TIMESTAMPTZ)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER AS $$
  SELECT EXTRACT(ISODOW FROM ts AT TIME ZONE 'Asia/Bangkok') BETWEEN 1 AND 6
     AND NOT sla_is_holiday((ts AT TIME ZONE 'Asia/Bangkok')::DATE);
$$;

CREATE OR REPLACE FUNCTION sla_work_start_of_day(ts TIMESTAMPTZ)
RETURNS TIMESTAMPTZ LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
DECLARE h INT; m INT; v_local TIMESTAMP;
BEGIN
  SELECT work_start_hour, work_start_min INTO h, m FROM sla_config WHERE id = 1;
  IF h IS NULL THEN h := 8; m := 30; END IF;
  -- Build the wall-clock timestamp in Bangkok, THEN convert to TIMESTAMPTZ.
  -- Explicit parens avoid the operator-precedence ambiguity that broke on
  -- Neon (AT TIME ZONE binding to make_interval's result).
  v_local := ((ts AT TIME ZONE 'Asia/Bangkok')::DATE)::TIMESTAMP
           + make_interval(hours => h, mins => m);
  RETURN v_local AT TIME ZONE 'Asia/Bangkok';
END;
$$;

CREATE OR REPLACE FUNCTION sla_work_end_of_day(ts TIMESTAMPTZ)
RETURNS TIMESTAMPTZ LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
DECLARE h INT; m INT; v_local TIMESTAMP;
BEGIN
  SELECT work_end_hour, work_end_min INTO h, m FROM sla_config WHERE id = 1;
  IF h IS NULL THEN h := 17; m := 30; END IF;
  v_local := ((ts AT TIME ZONE 'Asia/Bangkok')::DATE)::TIMESTAMP
           + make_interval(hours => h, mins => m);
  RETURN v_local AT TIME ZONE 'Asia/Bangkok';
END;
$$;

CREATE OR REPLACE FUNCTION sla_next_workday_start(ts TIMESTAMPTZ)
RETURNS TIMESTAMPTZ LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
DECLARE d TIMESTAMPTZ;
BEGIN
  d := ts + interval '1 day';
  WHILE NOT sla_is_workday(d) LOOP
    d := d + interval '1 day';
  END LOOP;
  RETURN sla_work_start_of_day(d);
END;
$$;

CREATE OR REPLACE FUNCTION add_business_hours(start_ts TIMESTAMPTZ, hours NUMERIC)
RETURNS TIMESTAMPTZ LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
DECLARE
  remaining   NUMERIC := hours;
  cur         TIMESTAMPTZ := start_ts;
  day_start   TIMESTAMPTZ;
  day_end     TIMESTAMPTZ;
  day_avail   NUMERIC;
BEGIN
  IF hours <= 0 THEN RETURN start_ts; END IF;
  IF NOT sla_is_workday(cur) THEN
    cur := sla_work_start_of_day(sla_next_workday_start(cur));
  END IF;

  WHILE remaining > 0 LOOP
    day_start := sla_work_start_of_day(cur);
    day_end   := sla_work_end_of_day(cur);
    IF cur < day_start THEN cur := day_start; END IF;
    day_avail := extract(epoch FROM (day_end - cur)) / 3600.0;
    IF day_avail <= 0 THEN
      cur := sla_work_start_of_day(sla_next_workday_start(cur));
      CONTINUE;
    END IF;
    IF remaining <= day_avail THEN
      cur := cur + make_interval(secs => remaining * 3600);
      remaining := 0;
    ELSE
      remaining := remaining - day_avail;
      cur := sla_work_start_of_day(sla_next_workday_start(day_end));
    END IF;
  END LOOP;
  RETURN cur;
END;
$$;

CREATE OR REPLACE FUNCTION calc_response_deadline(start_ts TIMESTAMPTZ)
RETURNS TIMESTAMPTZ LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
DECLARE h NUMERIC;
BEGIN
  SELECT response_hours INTO h FROM sla_config WHERE id = 1;
  IF h IS NULL THEN h := 4; END IF;
  RETURN add_business_hours(start_ts, h);
END;
$$;

CREATE OR REPLACE FUNCTION calc_onsite_deadline(start_ts TIMESTAMPTZ)
RETURNS TIMESTAMPTZ LANGUAGE plpgsql STABLE SECURITY DEFINER AS $$
DECLARE h NUMERIC;
BEGIN
  SELECT onsite_hours INTO h FROM sla_config WHERE id = 1;
  IF h IS NULL THEN h := 18; END IF;
  RETURN add_business_hours(start_ts, h);
END;
$$;

-- BEFORE INSERT: set sla_response_dl (025)
CREATE OR REPLACE FUNCTION set_case_response_deadline()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  IF NEW.sla_response_dl IS NULL THEN
    NEW.sla_response_dl := calc_response_deadline(COALESCE(NEW.created_at, now()));
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_case_response_deadline BEFORE INSERT ON repair_cases
  FOR EACH ROW EXECUTE FUNCTION set_case_response_deadline();

-- ============ Notification event→email-flag map (029) ============
CREATE OR REPLACE FUNCTION email_flag_for_event(p_event TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_event
    WHEN 'case_created'      THEN 'notify_on_create'
    WHEN 'case_assigned'     THEN 'notify_on_assign'
    WHEN 'case_in_progress'  THEN 'notify_on_assign'
    WHEN 'case_resolved'     THEN 'notify_on_resolve'
    WHEN 'case_closed'       THEN 'notify_on_close'
    WHEN 'sla_breached'      THEN 'notify_on_sla_breach'
    ELSE NULL
  END;
$$;

-- ============ record_case_event (029) ============
CREATE OR REPLACE FUNCTION record_case_event(
  p_case_id   UUID,
  p_event     TEXT,
  p_actor_id  UUID DEFAULT NULL,
  p_metadata  JSONB DEFAULT NULL::JSONB
)
RETURNS INT
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_case         RECORD;
  v_line_group   TEXT;
  v_cfg          JSONB;
  v_line_enabled BOOLEAN;
  v_email_flag   TEXT;
  v_email_enabled BOOLEAN;
  v_inserted     INT := 0;
BEGIN
  SELECT rc.case_no, rc.title, rc.priority, rc.created_by,
         a.asset_code, a.vendor_id, v.group_id
    INTO v_case
  FROM repair_cases rc
  LEFT JOIN assets  a ON a.id = rc.asset_id
  LEFT JOIN vendors v ON v.id = a.vendor_id
  WHERE rc.id = p_case_id;

  IF v_case IS NULL THEN
    RAISE WARNING '[record_case_event] case % not found', p_case_id;
    RETURN 0;
  END IF;

  SELECT vg.line_group_id, vg.line_notify_config INTO v_line_group, v_cfg
    FROM vendor_groups vg WHERE vg.id = v_case.group_id;

  IF v_cfg IS NULL THEN
    v_line_enabled := p_event IN (
      'case_created','case_assigned','case_resolved','case_closed',
      'sla_warning','sla_breached','confirmation_requested');
  ELSE
    v_line_enabled := COALESCE((v_cfg ->> p_event)::BOOLEAN, FALSE);
  END IF;

  IF v_line_group IS NOT NULL AND v_line_enabled THEN
    INSERT INTO notification_outbox (case_id, event, channel, payload)
    VALUES (p_case_id, p_event, 'line',
      jsonb_build_object(
        'line_group_id', v_line_group, 'case_no', v_case.case_no,
        'title', v_case.title, 'priority', v_case.priority,
        'asset_code', v_case.asset_code, 'vendor_group_id', v_case.group_id
      ) || COALESCE(p_metadata, '{}'::jsonb));
    v_inserted := v_inserted + 1;
  END IF;

  v_email_flag := email_flag_for_event(p_event);
  IF v_email_flag IS NOT NULL AND v_case.created_by IS NOT NULL THEN
    EXECUTE format('SELECT COALESCE(%I, FALSE) FROM email_config WHERE id = 1', v_email_flag)
      INTO v_email_enabled;
    IF v_email_enabled THEN
      INSERT INTO notification_outbox (case_id, event, channel, payload)
      VALUES (p_case_id, p_event, 'email',
        jsonb_build_object(
          'recipient_user_id', v_case.created_by, 'case_no', v_case.case_no,
          'title', v_case.title, 'priority', v_case.priority, 'asset_code', v_case.asset_code
        ) || COALESCE(p_metadata, '{}'::jsonb));
      v_inserted := v_inserted + 1;
    END IF;
  END IF;

  RETURN v_inserted;
END;
$$;

-- ============ auto_assign_case_trigger (029) ============
CREATE OR REPLACE FUNCTION auto_assign_case_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_vendor RECORD;
  v_picked UUID;
  v_max    INT;
  v_strategy TEXT;
BEGIN
  IF NEW.assigned_to IS NOT NULL OR NEW.asset_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT v.auto_assign_enabled, v.auto_assign_strategy,
         v.max_active_tickets, v.last_assigned_index
    INTO v_vendor
  FROM vendors v JOIN assets a ON a.vendor_id = v.id
  WHERE a.id = NEW.asset_id;

  IF NOT FOUND OR NOT v_vendor.auto_assign_enabled THEN
    RETURN NEW;
  END IF;

  v_strategy := COALESCE(v_vendor.auto_assign_strategy, 'round_robin');
  v_max      := COALESCE(v_vendor.max_active_tickets, 10);

  WITH candidates AS (
    SELECT up.id,
           (SELECT COUNT(*) FROM repair_cases rc
              WHERE rc.assigned_to = up.id
                AND rc.status NOT IN ('closed','cancelled','resolved')) AS open_count,
           ROW_NUMBER() OVER (ORDER BY up.id) AS rn,
           COUNT(*)       OVER ()             AS cnt
    FROM user_profiles up
    WHERE up.vendor_id = (SELECT vendor_id FROM assets WHERE id = NEW.asset_id)
      AND up.role = 'vendor_staff'
      AND up.is_active = TRUE
  )
  SELECT id FROM candidates
   WHERE open_count < v_max
  ORDER BY
    CASE v_strategy WHEN 'round_robin'
      THEN (((rn - 1) - v_vendor.last_assigned_index) % GREATEST(cnt, 1)
            + GREATEST(cnt, 1)) % GREATEST(cnt, 1)
      ELSE NULL
    END ASC,
    CASE v_strategy WHEN 'least_tickets' THEN open_count END ASC,
    CASE v_strategy WHEN 'random' THEN random() END
  LIMIT 1
  INTO v_picked;

  IF v_picked IS NOT NULL THEN
    UPDATE repair_cases
       SET assigned_to = v_picked, responded_at = COALESCE(responded_at, now()), updated_at = now()
     WHERE id = NEW.id;
    IF v_strategy = 'round_robin' THEN
      UPDATE vendors SET last_assigned_index = last_assigned_index + 1, last_assigned_at = now()
       WHERE id = (SELECT vendor_id FROM assets WHERE id = NEW.asset_id);
    ELSE
      UPDATE vendors SET last_assigned_at = now()
       WHERE id = (SELECT vendor_id FROM assets WHERE id = NEW.asset_id);
    END IF;
    PERFORM record_case_event(NEW.id, 'case_assigned', NULL,
      jsonb_build_object('auto_assigned', true, 'assigned_to', v_picked));
  ELSE
    PERFORM record_case_event(NEW.id, 'case_assigned', NULL,
      jsonb_build_object('auto_assigned', false, 'reason', 'no_available_technician'));
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_repair_cases_auto_assign AFTER INSERT ON repair_cases
  FOR EACH ROW WHEN (NEW.assigned_to IS NULL)
  EXECUTE FUNCTION auto_assign_case_trigger();

-- ============ merge_cases RPC (022) ============
CREATE OR REPLACE FUNCTION merge_cases(p_source_id UUID, p_target_id UUID)
RETURNS TABLE(ok BOOLEAN, message TEXT, moved_comments INT, moved_attachments INT, moved_activities INT)
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_src repair_cases;
  v_tgt repair_cases;
  v_moved_comments INT := 0;
  v_moved_attachments INT := 0;
  v_moved_activities INT := 0;
BEGIN
  SELECT * INTO v_src FROM repair_cases WHERE id = p_source_id;
  SELECT * INTO v_tgt FROM repair_cases WHERE id = p_target_id;
  IF v_src.id IS NULL OR v_tgt.id IS NULL THEN
    RETURN QUERY SELECT FALSE, 'Case not found', 0, 0, 0; RETURN;
  END IF;
  IF p_source_id = p_target_id THEN
    RETURN QUERY SELECT FALSE, 'Cannot merge a case into itself', 0, 0, 0; RETURN;
  END IF;
  IF NOT can_access_case(v_src) OR NOT can_access_case(v_tgt) THEN
    RETURN QUERY SELECT FALSE, 'Not authorized', 0, 0, 0; RETURN;
  END IF;

  UPDATE ticket_comments SET case_id = p_target_id WHERE case_id = p_source_id;
  GET DIAGNOSTICS v_moved_comments = ROW_COUNT;
  UPDATE case_attachments SET case_id = p_target_id WHERE case_id = p_source_id;
  GET DIAGNOSTICS v_moved_attachments = ROW_COUNT;
  UPDATE case_activity_log SET case_id = p_target_id WHERE case_id = p_source_id;
  GET DIAGNOSTICS v_moved_activities = ROW_COUNT;

  UPDATE repair_cases SET status = 'cancelled', closed_at = now(), closed_by = current_app_user_id()
    WHERE id = p_source_id;

  INSERT INTO case_activity_log (case_id, user_id, action, metadata)
  VALUES (p_target_id, current_app_user_id(), 'merge',
    jsonb_build_object('source_case_id', p_source_id, 'moved_comments', v_moved_comments,
      'moved_attachments', v_moved_attachments, 'moved_activities', v_moved_activities));

  RETURN QUERY SELECT TRUE, 'Merged', v_moved_comments, v_moved_attachments, v_moved_activities;
END;
$$;

-- ============ bulk_update_cases RPC (023) ============
CREATE OR REPLACE FUNCTION bulk_update_cases(p_ids UUID[], p_status TEXT)
RETURNS TABLE(updated_count INT, skipped_ids UUID[], skipped_reasons TEXT[])
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE
  v_id UUID;
  v_skipped UUID[] := ARRAY[]::UUID[];
  v_reasons TEXT[] := ARRAY[]::TEXT[];
  v_updated INT := 0;
  v_rc repair_cases;
BEGIN
  IF get_user_role() NOT IN ('admin','supervisor') THEN
    RETURN QUERY SELECT 0, ARRAY[]::UUID[], ARRAY['Not authorized']::TEXT[]; RETURN;
  END IF;

  FOREACH v_id IN ARRAY p_ids LOOP
    SELECT * INTO v_rc FROM repair_cases WHERE id = v_id;
    IF v_rc.id IS NULL THEN
      v_skipped := array_append(v_skipped, v_id);
      v_reasons := array_append(v_reasons, 'not found');
      CONTINUE;
    END IF;
    IF NOT valid_status_transition(v_rc.status, p_status) THEN
      v_skipped := array_append(v_skipped, v_id);
      v_reasons := array_append(v_reasons, 'invalid transition ' || v_rc.status || '->' || p_status);
      CONTINUE;
    END IF;
    BEGIN
      UPDATE repair_cases SET status = p_status,
        responded_at = CASE WHEN p_status = 'responded' AND responded_at IS NULL THEN now() ELSE responded_at END,
        resolved_at  = CASE WHEN p_status = 'resolved' THEN now() ELSE resolved_at END,
        closed_at    = CASE WHEN p_status = 'closed' THEN now() ELSE closed_at END,
        closed_by    = CASE WHEN p_status = 'closed' THEN current_app_user_id() ELSE closed_by END
       WHERE id = v_id;
      v_updated := v_updated + 1;
    EXCEPTION WHEN check_violation THEN
      v_skipped := array_append(v_skipped, v_id);
      v_reasons := array_append(v_reasons, 'constraint: ' || SQLERRM);
    END;
  END LOOP;

  RETURN QUERY SELECT v_updated, v_skipped, v_reasons;
END;
$$;

-- ============ auto_escalate_cases (012) — cron-driven SLA escalation ============
CREATE OR REPLACE FUNCTION auto_escalate_cases()
RETURNS TABLE(case_id UUID, new_level INT)
LANGUAGE plpgsql SECURITY DEFINER
AS $$
DECLARE r RECORD;
BEGIN
  FOR r IN
    SELECT rc.id, rc.escalation_level, rc.status, rc.sla_response_dl, rc.sla_onsite_dl
    FROM repair_cases rc
    WHERE rc.status NOT IN ('closed','cancelled','resolved')
      AND rc.escalation_level < 3
      AND ((rc.status = 'pending' AND rc.sla_response_dl IS NOT NULL AND rc.sla_response_dl < now())
        OR (rc.status IN ('responded','in_progress') AND rc.sla_onsite_dl IS NOT NULL AND rc.sla_onsite_dl < now()))
  LOOP
    UPDATE repair_cases SET escalation_level = escalation_level + 1, updated_at = now() WHERE id = r.id;
    INSERT INTO case_activity_log (case_id, user_id, action, metadata)
      VALUES (r.id, NULL, 'escalation', jsonb_build_object('escalation_level', r.escalation_level + 1, 'auto', true));
    INSERT INTO notifications (user_id, case_id, type, message)
      SELECT up.id, r.id, 'escalation',
        '🚨 เคส ' || (SELECT case_no FROM repair_cases WHERE id = r.id) || ' ถูกยกระดับเป็นระดับ ' || (r.escalation_level + 1)
      FROM user_profiles up WHERE up.role IN ('admin','supervisor') AND up.is_active = true;
    case_id := r.id; new_level := r.escalation_level + 1; RETURN NEXT;
  END LOOP;
END;
$$;

-- ============ log_admin_action (012) ============
CREATE OR REPLACE FUNCTION log_admin_action(
  p_user_id UUID, p_action TEXT, p_entity_type TEXT,
  p_entity_id TEXT DEFAULT NULL, p_details JSONB DEFAULT NULL
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
  INSERT INTO admin_audit_log (user_id, action, entity_type, entity_id, details)
  VALUES (p_user_id, p_action, p_entity_type, p_entity_id, p_details);
END;
$$;

-- ============ cleanup_old_line_logs (005) ============
CREATE OR REPLACE FUNCTION cleanup_old_line_logs() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM line_webhook_logs WHERE received_at < now() - interval '7 days';
END;
$$;

-- ============================================
-- SEED DATA (run once on a fresh DB)
-- ============================================

-- Locations (from 001)
INSERT INTO locations (name, building, sort_order) VALUES
  ('MT 329','อาคาร MT',1),
  ('BT426','อาคาร BT',2),
  ('INC2 A601','อาคาร INC2',3),
  ('BT238','อาคาร BT',4),
  ('CO109','อาคาร CO',5)
ON CONFLICT (name) DO NOTHING;

-- Thai holidays 2026 (NSTDA list from 016 — supersedes 015)
INSERT INTO holidays (date, name) VALUES
  ('2026-01-01','วันขึ้นปีใหม่'),
  ('2026-01-02','วันหยุดพิเศษ'),
  ('2026-03-03','วันมาฆบูชา'),
  ('2026-04-06','วันจักรี'),
  ('2026-04-13','วันสงกรานต์'),
  ('2026-04-14','วันสงกรานต์'),
  ('2026-04-15','วันสงกรานต์'),
  ('2026-05-04','วันฉัตรมงคล'),
  ('2026-05-13','วันพืชมงคล'),
  ('2026-06-01','วันวิสาขบูชา ชดเชย'),
  ('2026-06-03','วันเฉลิมพระชนมพรรษาสมเด็จพระนางเจ้าฯ พระบรมราชินี'),
  ('2026-07-28','วันเฉลิมพระชนมพรรษาพระบาทสมเด็จพระเจ้าอยู่หัว'),
  ('2026-07-29','วันอาสาฬหบูชา'),
  ('2026-07-30','วันเข้าพรรษา'),
  ('2026-08-12','วันแม่แห่งชาติ'),
  ('2026-10-13','วันนวมินทรมหาราช'),
  ('2026-10-23','วันปิยมหาราช'),
  ('2026-12-07','วันพ่อแห่งชาติ ชดเชย'),
  ('2026-12-10','วันรัฐธรรมนูญ'),
  ('2026-12-31','วันสิ้นปี')
ON CONFLICT (date) DO NOTHING;
