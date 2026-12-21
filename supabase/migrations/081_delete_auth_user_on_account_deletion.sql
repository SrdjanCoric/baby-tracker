-- Account deletion removed the profile, household and activity rows but left the auth.users row.
-- Signing in again with the same Google or Apple account then reused that login, the
-- profile-creating trigger on auth.users never fired, and the app waited forever for a profile.
-- Deleting the auth.users row also ends every session and refresh token for the account.
-- health_entries.logged_by references auth.users without ON DELETE, so it is cleared first; the
-- entries themselves belong to the baby and stay with any remaining household.

CREATE OR REPLACE FUNCTION public.delete_user_account(user_id_param uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  requesting_user_id UUID;
  user_household_id UUID;
  member_count INTEGER;
  activities_count INTEGER := 0;
  babies_count INTEGER := 0;
  temp_count INTEGER;
BEGIN
  requesting_user_id := auth.uid();

  IF requesting_user_id IS NULL OR requesting_user_id != user_id_param THEN
    RAISE EXCEPTION 'You can only delete your own account'
      USING ERRCODE = '42501';
  END IF;

  SELECT household_id INTO user_household_id
  FROM users
  WHERE id = user_id_param;

  DELETE FROM feedings WHERE logged_by = user_id_param;
  GET DIAGNOSTICS temp_count = ROW_COUNT;
  activities_count := activities_count + temp_count;

  DELETE FROM sleep_sessions WHERE logged_by = user_id_param;
  GET DIAGNOSTICS temp_count = ROW_COUNT;
  activities_count := activities_count + temp_count;

  DELETE FROM diapers WHERE logged_by = user_id_param;
  GET DIAGNOSTICS temp_count = ROW_COUNT;
  activities_count := activities_count + temp_count;

  DELETE FROM pumping_sessions WHERE logged_by = user_id_param;
  GET DIAGNOSTICS temp_count = ROW_COUNT;
  activities_count := activities_count + temp_count;

  DELETE FROM growth_measurements WHERE logged_by = user_id_param;
  GET DIAGNOSTICS temp_count = ROW_COUNT;
  activities_count := activities_count + temp_count;

  DELETE FROM tummy_time_sessions WHERE logged_by = user_id_param;
  GET DIAGNOSTICS temp_count = ROW_COUNT;
  activities_count := activities_count + temp_count;

  IF user_household_id IS NOT NULL THEN
    SELECT COUNT(*) INTO member_count
    FROM users
    WHERE household_id = user_household_id;

    IF member_count = 1 THEN
      SELECT COUNT(*) INTO babies_count
      FROM babies
      WHERE household_id = user_household_id;

      -- Detach user from household BEFORE deleting it to avoid FK violation
      UPDATE users SET household_id = NULL WHERE id = user_id_param;

      DELETE FROM babies WHERE household_id = user_household_id;

      DELETE FROM households WHERE id = user_household_id;

      INSERT INTO deletion_audit_log (
        deleted_user_id,
        deletion_method,
        activities_deleted,
        babies_deleted,
        household_deleted
      ) VALUES (
        user_id_param,
        'self-service',
        activities_count,
        babies_count,
        TRUE
      );
    ELSE
      INSERT INTO deletion_audit_log (
        deleted_user_id,
        deletion_method,
        activities_deleted,
        babies_deleted,
        household_deleted
      ) VALUES (
        user_id_param,
        'self-service',
        activities_count,
        0,
        FALSE
      );
    END IF;
  ELSE
    INSERT INTO deletion_audit_log (
      deleted_user_id,
      deletion_method,
      activities_deleted,
      babies_deleted,
      household_deleted
    ) VALUES (
      user_id_param,
      'self-service',
      activities_count,
      0,
      FALSE
    );
  END IF;

  DELETE FROM users WHERE id = user_id_param;

  UPDATE health_entries SET logged_by = NULL WHERE logged_by = user_id_param;

  DELETE FROM auth.users WHERE id = user_id_param;
END;
$function$;
