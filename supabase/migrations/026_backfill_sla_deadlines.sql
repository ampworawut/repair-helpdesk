-- ============================================
-- 026_backfill_sla_deadlines.sql
-- One-time backfill so existing cases get SLA deadlines. Without this, only
-- cases created/transitioned AFTER migration 025 would have deadlines; the
-- dashboards/reports would continue to show zero breaches for historical
-- open cases.
--
-- Strategy:
--   - Pending cases: compute sla_response_dl from created_at.
--   - Cases that have responded_at (responded/in_progress/on_hold/resolved):
--     compute sla_onsite_dl from responded_at, and also set sla_response_dl
--     from created_at if still missing (so reports that filter on the
--     response SLA work for already-responded cases).
--   - Closed/cancelled cases are left untouched: they are terminal and
--     backdating deadlines for them would risk skewing historical reports.
--
-- Safe to re-run: the WHERE clauses only target rows where the column is NULL.
-- ============================================

-- Response deadline for all non-terminal cases missing one.
UPDATE repair_cases
SET sla_response_dl = calc_response_deadline(created_at)
WHERE sla_response_dl IS NULL
  AND status NOT IN ('closed', 'cancelled');

-- Onsite deadline for non-terminal cases that have responded_at but no onsite dl.
UPDATE repair_cases
SET sla_onsite_dl = calc_onsite_deadline(responded_at)
WHERE sla_onsite_dl IS NULL
  AND responded_at IS NOT NULL
  AND status NOT IN ('closed', 'cancelled');

-- Optional: log the backfill as a one-time event so it shows up in admin
-- audit trail. Comment out if log_admin_action is not desired here.
INSERT INTO admin_audit_log (user_id, action, entity_type, details)
VALUES (
  NULL,
  'backfill_sla_deadlines',
  'repair_cases',
  jsonb_build_object(
    'pending_backfilled',
    (SELECT count(*) FROM repair_cases WHERE sla_response_dl IS NOT NULL AND status = 'pending'),
    'note',
    'One-time backfill via migration 026'
  )
);
