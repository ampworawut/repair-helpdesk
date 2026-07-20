-- ============================================
-- 024_sla_engine_in_db.sql
-- Business-hours SLA engine ported into Postgres.
--
-- Replaces lib/sla.ts addBusinessHours() / calcResponseDeadline() /
-- calcOnsiteDeadline() so that deadlines are computed by the DB on every
-- insert and transition, regardless of which client path created the case.
--
-- All business-hour comparisons are interpreted in Asia/Bangkok (ICT, UTC+7,
-- no DST) regardless of the DB server's timezone. Stored columns remain
-- TIMESTAMPTZ. This eliminates the prior bug where the browser's local TZ
-- determined weekend/holiday classification.
--
-- All functions read the singleton sla_config row (014) for work hours and
-- the holidays table (015) for holiday dates.
--
-- Idempotent: CREATE OR REPLACE throughout.
-- ============================================

-- Is a given DATE a holiday in Thailand? (STABLE: depends on holidays table)
CREATE OR REPLACE FUNCTION sla_is_holiday(d DATE)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
  SELECT EXISTS (SELECT 1 FROM holidays WHERE date = d);
$$;

-- Is the Bangkok-wall-clock weekday of ts a working day (Mon-Fri, not holiday)?
CREATE OR REPLACE FUNCTION sla_is_workday(ts TIMESTAMPTZ)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER
AS $$
  SELECT
    EXTRACT(ISODOW FROM ts AT TIME ZONE 'Asia/Bangkok') BETWEEN 1 AND 6
    AND NOT sla_is_holiday((ts AT TIME ZONE 'Asia/Bangkok')::DATE);
$$;

-- Same Bangkok-calendar-day as ts, at work_start hour:min.
CREATE OR REPLACE FUNCTION sla_work_start_of_day(ts TIMESTAMPTZ)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql STABLE SECURITY DEFINER
AS $$
DECLARE
  v_start_hour INT;
  v_start_min  INT;
BEGIN
  SELECT work_start_hour, work_start_min INTO v_start_hour, v_start_min
    FROM sla_config WHERE id = 1;
  IF v_start_hour IS NULL THEN
    v_start_hour := 8; v_start_min := 30;  -- safe defaults if config missing
  END IF;
  RETURN ((ts AT TIME ZONE 'Asia/Bangkok')::DATE)::TIMESTAMP
       + make_interval(hours => v_start_hour, mins => v_start_min)
       AT TIME ZONE 'Asia/Bangkok';
END;
$$;

-- Same Bangkok-calendar-day as ts, at work_end hour:min.
CREATE OR REPLACE FUNCTION sla_work_end_of_day(ts TIMESTAMPTZ)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql STABLE SECURITY DEFINER
AS $$
DECLARE
  v_end_hour INT;
  v_end_min  INT;
BEGIN
  SELECT work_end_hour, work_end_min INTO v_end_hour, v_end_min
    FROM sla_config WHERE id = 1;
  IF v_end_hour IS NULL THEN
    v_end_hour := 17; v_end_min := 30;
  END IF;
  RETURN ((ts AT TIME ZONE 'Asia/Bangkok')::DATE)::TIMESTAMP
       + make_interval(hours => v_end_hour, mins => v_end_min)
       AT TIME ZONE 'Asia/Bangkok';
END;
$$;

-- First workday strictly after the Bangkok-calendar-day of ts, at work_start.
CREATE OR REPLACE FUNCTION sla_next_workday_start(ts TIMESTAMPTZ)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql STABLE SECURITY DEFINER
AS $$
DECLARE
  v_d DATE;
BEGIN
  v_d := (ts AT TIME ZONE 'Asia/Bangkok')::DATE + 1;
  WHILE NOT (
    EXTRACT(ISODOW FROM v_d) BETWEEN 1 AND 6
    AND NOT sla_is_holiday(v_d)
  ) LOOP
    v_d := v_d + 1;
  END LOOP;
  RETURN sla_work_start_of_day(v_d::TIMESTAMP AT TIME ZONE 'Asia/Bangkok');
END;
$$;

-- Add N business hours to start_ts, only counting time within work hours on
-- workdays. Mirrors addBusinessHours() in lib/sla.ts. Returns TIMESTAMPTZ.
CREATE OR REPLACE FUNCTION add_business_hours(start_ts TIMESTAMPTZ, hours NUMERIC)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql STABLE SECURITY DEFINER
AS $$
DECLARE
  v_remaining NUMERIC := hours;
  v_current   TIMESTAMPTZ := start_ts;
  v_day_end   TIMESTAMPTZ;
  v_avail_h   NUMERIC;
  v_guard     INT := 0;
BEGIN
  IF hours IS NULL OR hours <= 0 THEN
    RETURN start_ts;
  END IF;

  -- If before work hours on a workday, clamp to work_start.
  IF sla_is_workday(v_current) AND v_current < sla_work_start_of_day(v_current) THEN
    v_current := sla_work_start_of_day(v_current);
  END IF;

  -- If after work hours, weekend, or holiday, jump to next workday start.
  IF NOT sla_is_workday(v_current) OR v_current >= sla_work_end_of_day(v_current) THEN
    v_current := sla_next_workday_start(v_current);
  END IF;

  -- Walk forward, consuming available hours per workday. Guard against
  -- pathological infinite loops.
  WHILE v_remaining > 0 AND v_guard < 10000 LOOP
    v_guard := v_guard + 1;
    v_day_end := sla_work_end_of_day(v_current);
    v_avail_h := EXTRACT(EPOCH FROM (v_day_end - v_current)) / 3600.0;

    IF v_avail_h >= v_remaining THEN
      v_current := v_current + (v_remaining || ' hours')::INTERVAL;
      v_remaining := 0;
    ELSE
      v_remaining := v_remaining - v_avail_h;
      v_current := sla_next_workday_start(v_current);
    END IF;
  END LOOP;

  RETURN v_current;
END;
$$;

-- calc_response_deadline(start_ts): response_hours (from sla_config) business
-- hours from start_ts. Used by the BEFORE INSERT trigger in 025.
CREATE OR REPLACE FUNCTION calc_response_deadline(start_ts TIMESTAMPTZ)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql STABLE SECURITY DEFINER
AS $$
DECLARE
  v_hours NUMERIC;
BEGIN
  SELECT response_hours INTO v_hours FROM sla_config WHERE id = 1;
  IF v_hours IS NULL THEN v_hours := 4; END IF;
  RETURN add_business_hours(start_ts, v_hours);
END;
$$;

-- calc_onsite_deadline(start_ts): onsite_hours from sla_config business hours.
CREATE OR REPLACE FUNCTION calc_onsite_deadline(start_ts TIMESTAMPTZ)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql STABLE SECURITY DEFINER
AS $$
DECLARE
  v_hours NUMERIC;
BEGIN
  SELECT onsite_hours INTO v_hours FROM sla_config WHERE id = 1;
  IF v_hours IS NULL THEN v_hours := 18; END IF;
  RETURN add_business_hours(start_ts, v_hours);
END;
$$;
