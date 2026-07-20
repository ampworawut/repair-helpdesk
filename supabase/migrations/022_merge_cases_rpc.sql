-- ============================================
-- 022_merge_cases_rpc.sql
-- merge_cases(p_source_id, p_target_id) — atomic, role-gated case merge.
--
-- Replaces the client-side merge in components/cases/merge-case-button.tsx
-- which was non-transactional AND silently no-op'd for non-admins (the
-- attachments/activity tables have no UPDATE policy, so RLS denied the
-- updates while the UI toasted success).
--
-- Behavior:
--   - admin/supervisor only (else raises insufficient_privilege)
--   - source and target must differ, both exist, source not already terminal
--   - moves ticket_comments, case_attachments, case_activity_log to target
--   - cancels source (status -> cancelled, closed_at, closed_by)
--   - logs case_merged activity on target + admin_audit_log entry
--   - all in one transaction (SECURITY DEFINER bypasses RLS)
--
-- Returns: (ok, message, moved_comments, moved_attachments, moved_activities)
-- ============================================

CREATE OR REPLACE FUNCTION merge_cases(p_source_id UUID, p_target_id UUID)
RETURNS TABLE(
  ok BOOLEAN,
  message TEXT,
  moved_comments INT,
  moved_attachments INT,
  moved_activities INT
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_role        TEXT;
  v_source_no   TEXT;
  v_source_st   TEXT;
  v_target_st   TEXT;
  v_comments    INT := 0;
  v_attachments INT := 0;
  v_activities  INT := 0;
BEGIN
  v_role := get_user_role();
  IF v_role NOT IN ('admin', 'supervisor') THEN
    RAISE EXCEPTION 'Only admin or supervisor can merge cases'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_source_id IS NULL OR p_target_id IS NULL THEN
    RETURN QUERY SELECT FALSE, 'source or target id is null'::TEXT, 0, 0, 0;
    RETURN;
  END IF;

  IF p_source_id = p_target_id THEN
    RETURN QUERY SELECT FALSE, 'source and target must differ'::TEXT, 0, 0, 0;
    RETURN;
  END IF;

  SELECT case_no, status INTO v_source_no, v_source_st
    FROM repair_cases WHERE id = p_source_id;
  IF v_source_no IS NULL THEN
    RETURN QUERY SELECT FALSE, 'source case not found'::TEXT, 0, 0, 0;
    RETURN;
  END IF;

  SELECT status INTO v_target_st FROM repair_cases WHERE id = p_target_id;
  IF v_target_st IS NULL THEN
    RETURN QUERY SELECT FALSE, 'target case not found'::TEXT, 0, 0, 0;
    RETURN;
  END IF;

  IF v_source_st IN ('closed', 'cancelled') THEN
    RETURN QUERY SELECT FALSE,
      'source case is already ' || v_source_st :: TEXT, 0, 0, 0;
    RETURN;
  END IF;

  IF v_target_st IN ('closed', 'cancelled') THEN
    RETURN QUERY SELECT FALSE,
      'target case is already ' || v_target_st :: TEXT, 0, 0, 0;
    RETURN;
  END IF;

  -- Move child rows. Runs as SECURITY DEFINER so the missing UPDATE policies
  -- on case_attachments / case_activity_log don't block us.
  UPDATE ticket_comments   SET case_id = p_target_id WHERE case_id = p_source_id;
  GET DIAGNOSTICS v_comments = ROW_COUNT;

  UPDATE case_attachments SET case_id = p_target_id WHERE case_id = p_source_id;
  GET DIAGNOSTICS v_attachments = ROW_COUNT;

  UPDATE case_activity_log SET case_id = p_target_id WHERE case_id = p_source_id;
  GET DIAGNOSTICS v_activities = ROW_COUNT;

  -- Cancel the source. The state-machine trigger (021) allows cancelled as a
  -- terminal transition from any active status, so this passes.
  UPDATE repair_cases
    SET status = 'cancelled',
        closed_at = NOW(),
        closed_by = auth.uid()
    WHERE id = p_source_id;

  -- Visible marker on the target's timeline.
  INSERT INTO case_activity_log (case_id, user_id, action, metadata)
  VALUES (
    p_target_id,
    auth.uid(),
    'case_merged',
    jsonb_build_object('source_case_no', v_source_no, 'source_id', p_source_id)
  );

  -- Admin audit trail.
  PERFORM log_admin_action(
    auth.uid(),
    'merge_case',
    'repair_cases',
    p_source_id::TEXT,
    jsonb_build_object('target_id', p_target_id,
                       'moved_comments', v_comments,
                       'moved_attachments', v_attachments,
                       'moved_activities', v_activities)
  );

  RETURN QUERY SELECT TRUE,
    'merged ' || v_source_no :: TEXT,
    v_comments, v_attachments, v_activities;
  RETURN;
END;
$$;
