-- ============================================
-- 023_bulk_update_cases_rpc.sql
-- bulk_update_cases(p_ids, p_status) — per-row validated bulk status change.
--
-- Replaces the client's applyBulkStatus (app/cases/page.tsx) which issued a
-- single .update({status}).in('id', ids) with no transition validation and no
-- audit log. That allowed e.g. pending -> closed across 10 cases in one click,
-- skipping responded_at/resolved_at/confirmation_status and bypassing the
-- state machine.
--
-- Behavior:
--   - admin/supervisor only (else raises insufficient_privilege)
--   - validates p_status against the valid set
--   - per-row: skip if not found, already in target status, or illegal
--     transition (uses valid_status_transition from migration 021)
--   - applies the same timestamp/SLA side-effects as the client's changeStatus
--   - state-machine trigger (021) auto-logs each successful transition
--
-- Returns: (updated_count, skipped_ids[], skipped_reasons[])
-- skipped_reasons is parallel to skipped_ids (same index).
-- ============================================

CREATE OR REPLACE FUNCTION bulk_update_cases(p_ids UUID[], p_status TEXT)
RETURNS TABLE(
  updated_count INT,
  skipped_ids UUID[],
  skipped_reasons TEXT[]
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_role        TEXT;
  v_id          UUID;
  v_current     TEXT;
  v_paused_at   TIMESTAMPTZ;
  v_paused_sec  INT;
  v_elapsed     INT;
  v_upd_count   INT := 0;
  v_skip_ids    UUID[] := ARRAY[]::UUID[];
  v_skip_reasons TEXT[] := ARRAY[]::TEXT[];
BEGIN
  v_role := get_user_role();
  IF v_role NOT IN ('admin', 'supervisor') THEN
    RAISE EXCEPTION 'Only admin or supervisor can bulk-update cases'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_status NOT IN ('pending','responded','in_progress','on_hold','resolved','closed','cancelled') THEN
    RAISE EXCEPTION 'Invalid target status: %', p_status
      USING ERRCODE = 'check_violation';
  END IF;

  FOREACH v_id IN ARRAY p_ids
  LOOP
    SELECT status, sla_paused_at, sla_paused_total_seconds
      INTO v_current, v_paused_at, v_paused_sec
      FROM repair_cases WHERE id = v_id;

    IF v_current IS NULL THEN
      v_skip_ids := array_append(v_skip_ids, v_id);
      v_skip_reasons := array_append(v_skip_reasons, 'case not found');
      CONTINUE;
    END IF;

    IF v_current = p_status THEN
      v_skip_ids := array_append(v_skip_ids, v_id);
      v_skip_reasons := array_append(v_skip_reasons, 'already ' || p_status);
      CONTINUE;
    END IF;

    IF NOT valid_status_transition(v_current, p_status) THEN
      v_skip_ids := array_append(v_skip_ids, v_id);
      v_skip_reasons := array_append(v_skip_reasons,
        'illegal transition ' || v_current || ' -> ' || p_status);
      CONTINUE;
    END IF;

    -- Apply per-target-status side effects. Mirrors changeStatus in
    -- app/cases/[id]/page.tsx:328-348 so behavior stays identical.
    IF p_status = 'responded' THEN
      UPDATE repair_cases
        SET status = 'responded',
            responded_at = COALESCE(responded_at, NOW())
        WHERE id = v_id;

    ELSIF p_status = 'in_progress' THEN
      -- Resuming from on_hold: clear pause marker and accrue paused time.
      IF v_current = 'on_hold' AND v_paused_at IS NOT NULL THEN
        v_elapsed := EXTRACT(EPOCH FROM (NOW() - v_paused_at))::INT;
        UPDATE repair_cases
          SET status = 'in_progress',
              onsite_at = COALESCE(onsite_at, NOW()),
              sla_paused_at = NULL,
              sla_paused_total_seconds = COALESCE(v_paused_sec, 0) + v_elapsed
          WHERE id = v_id;
      ELSE
        UPDATE repair_cases
          SET status = 'in_progress',
              onsite_at = COALESCE(onsite_at, NOW())
          WHERE id = v_id;
      END IF;

    ELSIF p_status = 'on_hold' THEN
      UPDATE repair_cases
        SET status = 'on_hold',
            sla_paused_at = NOW()
        WHERE id = v_id;

    ELSIF p_status = 'resolved' THEN
      UPDATE repair_cases
        SET status = 'resolved',
            resolved_at = NOW(),
            confirmation_status = 'pending'
        WHERE id = v_id;

    ELSIF p_status = 'closed' THEN
      UPDATE repair_cases
        SET status = 'closed',
            closed_at = NOW(),
            closed_by = auth.uid()
        WHERE id = v_id;

    ELSIF p_status = 'cancelled' THEN
      UPDATE repair_cases
        SET status = 'cancelled',
            closed_at = NOW(),
            closed_by = auth.uid()
        WHERE id = v_id;

    ELSE
      -- p_status = 'pending' — only valid as an insert default, never as a
      -- transition. Should be unreachable because valid_status_transition
      -- returns FALSE for any -> pending, but guard anyway.
      v_skip_ids := array_append(v_skip_ids, v_id);
      v_skip_reasons := array_append(v_skip_reasons, 'cannot transition to pending');
      CONTINUE;
    END IF;

    v_upd_count := v_upd_count + 1;
  END LOOP;

  RETURN QUERY SELECT v_upd_count, v_skip_ids, v_skip_reasons;
  RETURN;
END;
$$;
