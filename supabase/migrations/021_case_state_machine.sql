-- ============================================
-- 021_case_state_machine.sql
-- Enforce the repair_cases status flow at the DB layer so it cannot be
-- bypassed by any client (UI, bulk update, crafted request).
--
-- Transition map (mirrors STATUS_FLOW in app/cases/[id]/page.tsx):
--   pending     -> responded, cancelled
--   responded   -> in_progress, on_hold, cancelled
--   in_progress -> resolved, on_hold, cancelled
--   on_hold     -> in_progress, cancelled
--   resolved    -> closed
--   closed      -> (terminal)
--   cancelled   -> (terminal)
--
-- Also auto-inserts a case_activity_log row on every successful transition
-- so audit no longer depends on the client remembering to log.
--
-- Idempotent. Applies to admins/supervisors too: forcing a skip-state
-- transition (e.g. pending -> closed) breaks timestamp/confirmation
-- assumptions relied on by reports. Use sequential transitions instead.
-- ============================================

CREATE OR REPLACE FUNCTION valid_status_transition(old_status TEXT, new_status TEXT)
RETURNS BOOLEAN AS $$
BEGIN
  IF old_status = new_status THEN
    RETURN TRUE;
  END IF;

  CASE old_status
    WHEN 'pending' THEN
      RETURN new_status IN ('responded', 'cancelled');
    WHEN 'responded' THEN
      RETURN new_status IN ('in_progress', 'on_hold', 'cancelled');
    WHEN 'in_progress' THEN
      RETURN new_status IN ('resolved', 'on_hold', 'cancelled');
    WHEN 'on_hold' THEN
      RETURN new_status IN ('in_progress', 'cancelled');
    WHEN 'resolved' THEN
      RETURN new_status = 'closed';
    WHEN 'closed' THEN
      RETURN FALSE;
    WHEN 'cancelled' THEN
      RETURN FALSE;
    ELSE
      RETURN FALSE;
  END CASE;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- BEFORE UPDATE validator.
-- Only fires when status actually changes; non-status edits (assigned_to,
-- category, confirmation_status, SLA pause fields, etc.) pass through untouched.
CREATE OR REPLACE FUNCTION enforce_case_status_transition()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT valid_status_transition(OLD.status, NEW.status) THEN
      RAISE EXCEPTION 'Invalid case status transition: % -> %',
        COALESCE(OLD.status, '<null>'), COALESCE(NEW.status, '<null>')
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_case_status_transition ON repair_cases;
CREATE TRIGGER trg_case_status_transition
  BEFORE UPDATE ON repair_cases
  FOR EACH ROW
  EXECUTE FUNCTION enforce_case_status_transition();

-- AFTER UPDATE auditor.
-- Writes one case_activity_log row whenever status changes. Runs as SECURITY
-- DEFINER so it can insert into case_activity_log regardless of the caller's
-- role/RLS (matching the existing auto_escalate_cases pattern from 012).
CREATE OR REPLACE FUNCTION log_case_status_change()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO case_activity_log (case_id, user_id, action, old_value, new_value, metadata)
    VALUES (
      NEW.id,
      auth.uid(),
      'status_change',
      OLD.status,
      NEW.status,
      jsonb_build_object('old_status', OLD.status, 'new_status', NEW.status)
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_log_case_status_change ON repair_cases;
CREATE TRIGGER trg_log_case_status_change
  AFTER UPDATE ON repair_cases
  FOR EACH ROW
  WHEN (NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION log_case_status_change();
