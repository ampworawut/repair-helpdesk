-- ============================================
-- 020_fix_profiles_update_rls.sql
-- Prevent non-admins from changing protected profile columns
-- (role, vendor_id, vendor_group_id, is_active).
--
-- Background: profiles_update_self (001) is
--   FOR UPDATE USING (id = auth.uid())
-- with no WITH CHECK, so any user can flip their own
-- role -> 'admin' or vendor_group_id to escalate privileges
-- and access another vendor's cases. RLS WITH CHECK cannot
-- compare NEW vs OLD values, so we enforce it via a trigger.
--
-- Idempotent: safe to run multiple times.
-- ============================================

-- BEFORE UPDATE trigger that blocks protected-column changes by non-admins.
-- get_user_role() is SECURITY DEFINER (defined in 001) so it works inside the trigger.
CREATE OR REPLACE FUNCTION protect_profile_columns()
RETURNS TRIGGER AS $$
BEGIN
  IF get_user_role() <> 'admin' THEN
    IF NEW.role            IS DISTINCT FROM OLD.role
       OR NEW.vendor_id        IS DISTINCT FROM OLD.vendor_id
       OR NEW.vendor_group_id  IS DISTINCT FROM OLD.vendor_group_id
       OR NEW.is_active        IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Non-admins cannot change protected profile columns (role, vendor_id, vendor_group_id, is_active)'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS profiles_protect_columns ON user_profiles;
CREATE TRIGGER profiles_protect_columns
  BEFORE UPDATE ON user_profiles
  FOR EACH ROW EXECUTE FUNCTION protect_profile_columns();
