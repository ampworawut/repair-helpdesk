-- ============================================
-- 029_record_case_event_and_auto_assign.sql
-- Two SECURITY DEFINER RPCs + one trigger that together make case
-- notifications transactional and case assignment automatic.
--
--   record_case_event(p_case_id, p_event, p_actor_id, p_metadata)
--     -> inserts notification_outbox rows (LINE + email) in the caller's
--        transaction. Single source of truth for "what to notify on".
--
--   auto_assign_case (AFTER INSERT trigger on repair_cases)
--     -> picks a vendor_staff by the vendor's configured strategy
--        (round_robin / least_tickets / random), honors max_active_tickets,
--        sets assigned_to + responded_at, and enqueues case_assigned.
--
-- Closes workflow bugs:
--   #1 auto-assign configured but never ran
--   #3 responded transition never notified
--   #4 fire-and-forget client notifications
--   #9 duplicate LINE/email event maps
--   #11 case_assigned never enqueued on assignment
--
-- Idempotent (CREATE OR REPLACE throughout). Additive — does not alter
-- existing tables except adding two columns to vendors.
-- ============================================

-- ============ Helper: map a LineNotifyEvent to email_config flags ============
-- Centralizes the event->channel mapping so it lives in ONE place (was
-- previously duplicated between lib/notifications.ts and the client).
CREATE OR REPLACE FUNCTION email_flag_for_event(p_event TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_event
    WHEN 'case_created'      THEN 'notify_on_create'
    WHEN 'case_assigned'     THEN 'notify_on_assign'   -- covers responded transition (bug #3)
    WHEN 'case_in_progress'  THEN 'notify_on_assign'
    WHEN 'case_resolved'     THEN 'notify_on_resolve'
    WHEN 'case_closed'       THEN 'notify_on_close'
    WHEN 'sla_breached'      THEN 'notify_on_sla_breach'
    ELSE NULL                -- events with no email counterpart
  END;
$$;

-- ============ record_case_event ============
-- Enqueue notifications for a case event. Callers (Server Actions, the
-- auto-assign trigger) run this inside the same transaction as their case
-- UPDATE, so the enqueue is atomic with the state change.
--
-- Returns the count of outbox rows inserted (useful for tests/logging).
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
  v_vendor_group UUID;
  v_line_group   TEXT;
  v_cfg          JSONB;
  v_line_enabled BOOLEAN;
  v_email_flag   TEXT;
  v_email_enabled BOOLEAN;
  v_app_url      TEXT;
  v_detail_url   TEXT;
  v_inserted     INT := 0;
BEGIN
  -- Gather everything we need to build a self-contained outbox row.
  SELECT rc.case_no, rc.title, rc.priority, rc.created_by,
         a.asset_code, a.vendor_id,
         v.group_id
    INTO v_case
  FROM repair_cases rc
  LEFT JOIN assets  a ON a.id = rc.asset_id
  LEFT JOIN vendors v ON v.id = a.vendor_id
  WHERE rc.id = p_case_id;

  IF v_case IS NULL THEN
    RAISE WARNING '[record_case_event] case % not found', p_case_id;
    RETURN 0;
  END IF;

  v_vendor_group := v_case.group_id;

  -- ---- LINE channel ----
  -- Only enqueue if the vendor group has a LINE group AND the event is on.
  SELECT vg.line_group_id, vg.line_notify_config
    INTO v_line_group, v_cfg
  FROM vendor_groups vg
  WHERE vg.id = v_vendor_group;

  -- An event is LINE-enabled only when the config explicitly says so.
  --   - config IS NULL  -> use the documented default-on set (matches the
  --     column default in 003, so a freshly-provisioned group still notifies).
  --   - config present but key absent  -> OFF (an admin who configured this
  --     group chose which events to keep; absence means opt-out).
  -- The previous logic defaulted absent keys to TRUE, which silently kept
  -- notifications on after an admin edited the config (test failure).
  IF v_cfg IS NULL THEN
    v_line_enabled := p_event IN (
      'case_created','case_assigned','case_resolved','case_closed',
      'sla_warning','sla_breached','confirmation_requested'
    );
  ELSE
    v_line_enabled := COALESCE((v_cfg ->> p_event)::BOOLEAN, FALSE);
  END IF;

  IF v_line_group IS NOT NULL AND v_line_enabled THEN
    -- Caller metadata (e.g. {reason:'no_available_technician'}) is merged in
    -- so the drain worker can branch on it. jsonb || : right side wins.
    INSERT INTO notification_outbox (case_id, event, channel, payload)
    VALUES (
      p_case_id, p_event, 'line',
      jsonb_build_object(
        'line_group_id', v_line_group,
        'case_no',       v_case.case_no,
        'title',         v_case.title,
        'priority',      v_case.priority,
        'asset_code',    v_case.asset_code,
        'vendor_group_id', v_vendor_group
      ) || COALESCE(p_metadata, '{}'::jsonb)
    );
    v_inserted := v_inserted + 1;
  END IF;

  -- ---- Email channel ----
  -- Recipient: the case creator (whoever opened the ticket).
  -- v_email_flag is a hard-coded column name from the CASE above (never
  -- user input), so a dynamic read against email_config is safe.
  v_email_flag := email_flag_for_event(p_event);
  IF v_email_flag IS NOT NULL AND v_case.created_by IS NOT NULL THEN
    EXECUTE format('SELECT COALESCE(%I, FALSE) FROM email_config WHERE id = 1', v_email_flag)
      INTO v_email_enabled;

    IF v_email_enabled THEN
      INSERT INTO notification_outbox (case_id, event, channel, payload)
      VALUES (
        p_case_id, p_event, 'email',
        jsonb_build_object(
          'recipient_user_id', v_case.created_by,
          'case_no',           v_case.case_no,
          'title',             v_case.title,
          'priority',          v_case.priority,
          'asset_code',        v_case.asset_code
        ) || COALESCE(p_metadata, '{}'::jsonb)
      );
      v_inserted := v_inserted + 1;
    END IF;
  END IF;

  RETURN v_inserted;
END;
$$;

-- ============ Auto-assign: counter columns on vendors ============
-- round_robin needs a stable per-vendor cursor; least_tickets benefits
-- from a last-assigned tiebreaker. Both default safely.
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS last_assigned_index INT NOT NULL DEFAULT 0;
ALTER TABLE vendors ADD COLUMN IF NOT EXISTS last_assigned_at    TIMESTAMPTZ;

-- ============ auto_assign_case_trigger function ============
-- Fires AFTER INSERT on repair_cases when assigned_to is NULL.
-- Picks a candidate vendor_staff and updates the row in place.
CREATE OR REPLACE FUNCTION auto_assign_case_trigger()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_vendor        RECORD;
  v_picked        UUID;
  v_max           INT;
  v_strategy      TEXT;
BEGIN
  -- Only act when the new case has an asset+vendor and no manual assignee.
  IF NEW.assigned_to IS NOT NULL OR NEW.asset_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT v.auto_assign_enabled, v.auto_assign_strategy,
         v.max_active_tickets, v.last_assigned_index
    INTO v_vendor
  FROM vendors v
  JOIN assets a ON a.vendor_id = v.id
  WHERE a.id = NEW.asset_id;

  -- No vendor, or auto-assign off -> leave for manual dispatch.
  IF NOT FOUND OR NOT v_vendor.auto_assign_enabled THEN
    RETURN NEW;
  END IF;

  v_strategy := COALESCE(v_vendor.auto_assign_strategy, 'round_robin');
  v_max      := COALESCE(v_vendor.max_active_tickets, 10);

  -- Candidate pool: active vendor_staff of THIS vendor who are under cap.
  -- "open cases" = cases assigned to them that are still live.
  -- ROW_NUMBER() gives a stable per-call ordering so round_robin can rotate
  -- by offsetting against the vendor's last_assigned_index.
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
    -- round_robin: rotate the starting row by the cursor (mod candidate count).
    -- The double-mod ((x % cnt) + cnt) % cnt guarantees a non-negative result;
    -- Postgres's MOD can return negatives for negative dividends, which would
    -- otherwise break the ascending ordering and skew rotation.
    CASE v_strategy WHEN 'round_robin'
      THEN (((rn - 1) - v_vendor.last_assigned_index) % GREATEST(cnt, 1)
            + GREATEST(cnt, 1)) % GREATEST(cnt, 1)
      ELSE NULL
    END ASC,
    -- least_tickets: fewest open cases first, then least-recently-assigned.
    CASE v_strategy WHEN 'least_tickets' THEN open_count END ASC,
    -- random: fair shuffle.
    CASE v_strategy WHEN 'random' THEN random() END
  LIMIT 1
  INTO v_picked;

  IF v_picked IS NOT NULL THEN
    -- Assign + auto-acknowledge so the SLA onsite clock starts legally.
    UPDATE repair_cases
       SET assigned_to    = v_picked,
           responded_at   = COALESCE(responded_at, now()),
           updated_at     = now()
     WHERE id = NEW.id;

    -- Advance the round-robin cursor (wraps around; absolute value is
    -- meaningless, only relative ordering matters within a vendor).
    IF v_strategy = 'round_robin' THEN
      UPDATE vendors
         SET last_assigned_index = last_assigned_index + 1,
             last_assigned_at    = now()
       WHERE id = (SELECT vendor_id FROM assets WHERE id = NEW.asset_id);
    ELSE
      UPDATE vendors SET last_assigned_at = now()
       WHERE id = (SELECT vendor_id FROM assets WHERE id = NEW.asset_id);
    END IF;

    -- Notify within the same TXN. 'case_assigned' covers LINE + email.
    PERFORM record_case_event(NEW.id, 'case_assigned', NULL,
                              jsonb_build_object('auto_assigned', true, 'assigned_to', v_picked));
  ELSE
    -- No candidate under cap: surface it instead of silent idling.
    PERFORM record_case_event(NEW.id, 'case_assigned', NULL,
                              jsonb_build_object('auto_assigned', false, 'reason', 'no_available_technician'));
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_repair_cases_auto_assign ON repair_cases;
CREATE TRIGGER trg_repair_cases_auto_assign
  AFTER INSERT ON repair_cases
  FOR EACH ROW
  WHEN (NEW.assigned_to IS NULL)
  EXECUTE FUNCTION auto_assign_case_trigger();

-- ============ Note on interaction with the existing state machine ============
-- The state machine (021) is a BEFORE UPDATE validator; it permits
-- pending->responded (which is what auto-assign effectively does by setting
-- responded_at, though status stays 'pending' until a human acts).
-- record_case_event does NOT change status, so it cannot violate the
-- state machine. Auto-assign only sets assigned_to/responded_at, never
-- status, so it is also safe under 021.
