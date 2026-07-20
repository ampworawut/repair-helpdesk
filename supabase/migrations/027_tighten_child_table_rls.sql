-- ============================================
-- 027_tighten_child_table_rls.sql
-- Close the authorization hole on case_attachments, ticket_comments, and
-- case_activity_log INSERT policies (audit finding #16).
--
-- Before: all three tables had `WITH CHECK (true)` on INSERT, so any
-- authenticated user could:
--   - attach arbitrary files to ANY case (with an S3 URL they control)
--   - forge activity-log entries on any case, impersonating other users
--   - post comments to any case_id regardless of access
--
-- After: every INSERT must reference a case_id the caller can access
-- (via can_access_case). System paths (LINE webhook, RPCs, admin routes)
-- use the service-role client and bypass RLS, so they are unaffected.
--
-- Depends on: can_access_case() from migration 009.
-- Idempotent.
-- ============================================

-- UUID-keyed wrapper around can_access_case(record). The existing function
-- takes a repair_cases row; for INSERT policies on child tables we only have
-- a case_id, so we resolve and check in one shot. SECURITY DEFINER bypasses
-- RLS on repair_cases (avoiding recursion through cases_select).
CREATE OR REPLACE FUNCTION can_access_case_id(p_case_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
  SELECT EXISTS (
    SELECT 1 FROM repair_cases c
    WHERE c.id = p_case_id AND can_access_case(c)
  );
$$;

-- ─────────────── case_attachments ───────────────

-- Drop the permissive INSERT policy and replace with a case-access check.
DROP POLICY IF EXISTS attachments_insert_all ON case_attachments;
DROP POLICY IF EXISTS attachments_insert_case_access ON case_attachments;
CREATE POLICY attachments_insert_case_access
  ON case_attachments FOR INSERT
  WITH CHECK (can_access_case_id(case_id));

-- Explicit admin-only UPDATE policy. Previously there was no UPDATE policy
-- (default-deny for non-admins; admins could update via attachments_admin_all
-- FOR ALL). This documents the intent and keeps behavior identical.
DROP POLICY IF EXISTS attachments_update_admin ON case_attachments;
CREATE POLICY attachments_update_admin
  ON case_attachments FOR UPDATE
  USING (get_user_role() = 'admin')
  WITH CHECK (get_user_role() = 'admin');

-- ─────────────── ticket_comments ───────────────

-- INSERT: caller must be the author AND have access to the case.
-- The author_id check prevents impersonation (posting as another user).
DROP POLICY IF EXISTS comments_insert_auth ON ticket_comments;
DROP POLICY IF EXISTS comments_insert_case_access ON ticket_comments;
CREATE POLICY comments_insert_case_access
  ON ticket_comments FOR INSERT
  WITH CHECK (auth.uid() = author_id AND can_access_case_id(case_id));

-- Preserve existing own-comment UPDATE policy.
DROP POLICY IF EXISTS comments_update_own ON ticket_comments;
CREATE POLICY comments_update_own
  ON ticket_comments FOR UPDATE
  USING (auth.uid() = author_id);

-- ─────────────── case_activity_log ───────────────

-- INSERT: caller must have access to the case. We do NOT enforce
-- user_id = auth.uid() because legitimate system paths (LINE webhook inserts
-- with user_id = NULL, auto_escalate_cases) write here; those paths use the
-- service-role client and bypass this policy anyway, so the check only
-- governs direct client inserts.
DROP POLICY IF EXISTS activity_insert_all ON case_activity_log;
DROP POLICY IF EXISTS activity_insert_case_access ON case_activity_log;
CREATE POLICY activity_insert_case_access
  ON case_activity_log FOR INSERT
  WITH CHECK (can_access_case_id(case_id));

-- Explicit admin-only UPDATE policy (was default-deny for non-admins).
DROP POLICY IF EXISTS activity_update_admin ON case_activity_log;
CREATE POLICY activity_update_admin
  ON case_activity_log FOR UPDATE
  USING (get_user_role() = 'admin')
  WITH CHECK (get_user_role() = 'admin');
