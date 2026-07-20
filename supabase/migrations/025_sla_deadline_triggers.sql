-- ============================================
-- 025_sla_deadline_triggers.sql
-- Wire the SLA engine into the case lifecycle.
--
-- Two additions:
--   a) BEFORE INSERT trigger on repair_cases: set sla_response_dl from created_at.
--   b) Extend enforce_case_status_transition() (from 021) to set sla_onsite_dl
--      when transitioning INTO 'responded'.
--
-- After this migration:
--   - Every newly created case gets sla_response_dl automatically.
--   - Every case transitioned to 'responded' gets sla_onsite_dl automatically.
--   - Dashboard / reports / case-detail SLA widgets / auto_escalate_cases all
--     start working because the columns are no longer NULL.
--
-- Idempotent.
-- ============================================

-- (a) Set response deadline on case creation.
CREATE OR REPLACE FUNCTION set_case_response_deadline()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.sla_response_dl IS NULL
     AND COALESCE(NEW.status, 'pending') = 'pending' THEN
    NEW.sla_response_dl := calc_response_deadline(COALESCE(NEW.created_at, NOW()));
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_case_response_deadline ON repair_cases;
CREATE TRIGGER trg_case_response_deadline
  BEFORE INSERT ON repair_cases
  FOR EACH ROW
  EXECUTE FUNCTION set_case_response_deadline();

-- (b) Extend the state-machine trigger to compute the onsite SLA deadline
-- the first time the case enters 'responded'. CREATE OR REPLACE so the
-- existing transition validation (from 021) is preserved verbatim, with the
-- new side-effect appended after the validation block.
CREATE OR REPLACE FUNCTION enforce_case_status_transition()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT valid_status_transition(OLD.status, NEW.status) THEN
      RAISE EXCEPTION 'Invalid case status transition: % -> %',
        COALESCE(OLD.status, '<null>'), COALESCE(NEW.status, '<null>')
        USING ERRCODE = 'check_violation';
    END IF;

    -- Compute the onsite SLA deadline the first time we enter 'responded'.
    -- COALESCE on responded_at: the bulk RPC and client changeStatus both
    -- set responded_at = NOW() on this transition; the COALESCE covers any
    -- path that forgets to.
    IF NEW.status = 'responded'
       AND OLD.status IS DISTINCT FROM 'responded'
       AND NEW.sla_onsite_dl IS NULL THEN
      NEW.sla_onsite_dl := calc_onsite_deadline(COALESCE(NEW.responded_at, NOW()));
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
