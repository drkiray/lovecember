-- Run only in a test database after supabase/setup.sql. Changes roll back.
BEGIN;

DELETE FROM lovecember_private.access;
DELETE FROM lovecember_private.gifts WHERE day = 7;

SET LOCAL ROLE anon;
DO $$
BEGIN
  IF public.lovecember_calendar(NULL, 'access_status') IS DISTINCT FROM '{"mode":"setup"}'::jsonb THEN
    RAISE EXCEPTION 'A new calendar must offer PIN setup';
  END IF;

  BEGIN
    PERFORM public.lovecember_calendar(NULL, 'set_pin', new_pin => '12345');
    RAISE EXCEPTION 'Invalid PIN was accepted';
  EXCEPTION WHEN SQLSTATE 'PT400' THEN NULL;
  END;

  PERFORM public.lovecember_calendar(NULL, 'set_pin', new_pin => '0042');
  IF public.lovecember_calendar(NULL, 'access_status') IS DISTINCT FROM '{"mode":"login"}'::jsonb
    OR public.lovecember_calendar('0042', 'list') IS NULL THEN
    RAISE EXCEPTION 'A newly set PIN must work for a second client';
  END IF;

  BEGIN
    PERFORM public.lovecember_calendar('0042', 'set_pin', new_pin => '1234');
    RAISE EXCEPTION 'The PIN could be overwritten';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;
END $$;
RESET ROLE;

DELETE FROM lovecember_private.access;
INSERT INTO lovecember_private.access (singleton, key_hash)
VALUES (true, sha256(convert_to(repeat('c', 64), 'UTF8')));
DELETE FROM lovecember_private.gifts WHERE day = 30;

SET LOCAL ROLE anon;
DO $$
DECLARE
  old_key text := repeat('c', 64);
  test_key text := '0079';
  response jsonb;
  previous_gift jsonb;
  original_id uuid;
  replacement_id uuid;
BEGIN
  IF public.lovecember_calendar(NULL, 'access_status') IS DISTINCT FROM '{"mode":"migrate"}'::jsonb THEN
    RAISE EXCEPTION 'A calendar with a legacy key must offer a protected upgrade';
  END IF;

  BEGIN
    PERFORM public.lovecember_calendar(NULL, 'set_pin', new_pin => '1111');
    RAISE EXCEPTION 'Unauthenticated setup replaced the legacy key';
  EXCEPTION WHEN SQLSTATE 'PT401' THEN NULL;
  END;

  PERFORM public.lovecember_calendar(old_key, 'seal', 30, 'Сохранённый подарок');
  previous_gift := public.lovecember_calendar(old_key, 'open', 30);
  response := public.lovecember_calendar(upper(old_key), 'set_pin', new_pin => test_key);
  IF NOT response @> jsonb_build_array(previous_gift)
    OR public.lovecember_calendar(test_key, 'list') IS DISTINCT FROM response THEN
    RAISE EXCEPTION 'Migrating to a PIN must preserve the existing gift';
  END IF;

  BEGIN
    PERFORM public.lovecember_calendar(old_key, 'list');
    RAISE EXCEPTION 'The legacy key still works after migrating';
  EXCEPTION WHEN SQLSTATE 'PT401' THEN NULL;
  END;

  BEGIN
    PERFORM public.lovecember_calendar('0080', 'list');
    RAISE EXCEPTION 'Invalid PIN allowed access';
  EXCEPTION WHEN SQLSTATE 'PT401' THEN NULL;
  END;

  BEGIN
    PERFORM gift FROM lovecember_private.gifts;
    RAISE EXCEPTION 'Anonymous role read the private gift table';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM public.lovecember_calendar(test_key, 'seal', 7, E'строка\nстрока');
    RAISE EXCEPTION 'Multiple gift lines were accepted';
  EXCEPTION WHEN SQLSTATE 'PT400' THEN NULL;
  END;

  response := public.lovecember_calendar(test_key, 'seal', 7, 'Ужин при свечах');
  IF response IS DISTINCT FROM '{"day":7,"status":"sealed","gift":null}'::jsonb THEN
    RAISE EXCEPTION 'Seal must conceal the gift: %', response;
  END IF;

  BEGIN
    PERFORM public.lovecember_calendar(test_key, 'seal', 7, 'Подмена');
    RAISE EXCEPTION 'Second seal overwrote the first gift';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;

  response := public.lovecember_calendar(test_key, 'list');
  IF NOT response @> '[{"day":7,"status":"sealed","gift":null}]'::jsonb THEN
    RAISE EXCEPTION 'Calendar must conceal sealed gift: %', response;
  END IF;

  SELECT (item->>'gift_id')::uuid INTO STRICT original_id
  FROM jsonb_array_elements(response) AS item
  WHERE item->>'day' = '7';
  IF original_id IS NULL THEN
    RAISE EXCEPTION 'Calendar must identify the gift in the selected day';
  END IF;

  BEGIN
    PERFORM public.lovecember_calendar(test_key, 'delete', 7, expected_gift_id => original_id);
    RAISE EXCEPTION 'A sealed gift was removed';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;

  BEGIN
    PERFORM public.lovecember_calendar(test_key, 'open', 7);
    RAISE EXCEPTION 'A PIN client opened the gift without identifying it';
  EXCEPTION WHEN SQLSTATE 'PT400' THEN NULL;
  END;

  response := public.lovecember_calendar(test_key, 'open', 7, expected_gift_id => original_id);
  IF response IS DISTINCT FROM jsonb_build_object(
    'day', 7, 'status', 'opened', 'gift', 'Ужин при свечах', 'gift_id', original_id, 'completed', false, 'author', NULL
  ) THEN
    RAISE EXCEPTION 'Opening must reveal the original gift: %', response;
  END IF;

  IF public.lovecember_calendar(test_key, 'open', 7, expected_gift_id => original_id) IS DISTINCT FROM response THEN
    RAISE EXCEPTION 'Opening again must return the same gift';
  END IF;

  IF NOT public.lovecember_calendar(test_key, 'list') @> jsonb_build_array(response) THEN
    RAISE EXCEPTION 'A fresh client must see the opened gift';
  END IF;

  BEGIN
    PERFORM public.lovecember_calendar('0080', 'delete', 7, expected_gift_id => original_id);
    RAISE EXCEPTION 'Invalid PIN could remove the gift';
  EXCEPTION WHEN SQLSTATE 'PT401' THEN NULL;
  END;

  PERFORM public.lovecember_calendar(test_key, 'assign_author', 7, expected_gift_id => original_id, gift_author => 'margo');
  IF NOT public.lovecember_calendar(test_key, 'mine', gift_author => 'margo') @> '[{"day":7,"gift":"Ужин при свечах"}]'::jsonb THEN
    RAISE EXCEPTION 'An old opened gift must be assignable to its author';
  END IF;
  BEGIN
    PERFORM public.lovecember_calendar(test_key, 'assign_author', 7, expected_gift_id => original_id, gift_author => 'owner');
    RAISE EXCEPTION 'An assigned gift could be claimed again';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;

  response := public.lovecember_calendar(test_key, 'complete', 7, expected_gift_id => original_id);
  IF response->>'completed' <> 'true' OR NOT public.lovecember_calendar(test_key, 'list') @> '[{"day":7,"completed":true}]'::jsonb THEN
    RAISE EXCEPTION 'Completion must be shared on the calendar';
  END IF;

  response := public.lovecember_calendar(test_key, 'delete', 7, expected_gift_id => original_id);
  IF response IS DISTINCT FROM '{"day":7,"status":"empty","gift":null}'::jsonb
    OR public.lovecember_calendar(test_key, 'list') @> '[{"day":7}]'::jsonb THEN
    RAISE EXCEPTION 'Removing a gift must free its day for both clients: %', response;
  END IF;

  IF public.lovecember_calendar(test_key, 'delete', 7, expected_gift_id => original_id) IS DISTINCT FROM response THEN
    RAISE EXCEPTION 'A retry is safe after the gift is already gone';
  END IF;

  PERFORM public.lovecember_calendar(test_key, 'seal', 7, 'Ужин при свечах', gift_author => 'owner');
  IF NOT public.lovecember_calendar(test_key, 'mine', gift_author => 'owner') @> '[{"day":7,"gift":"Ужин при свечах"}]'::jsonb OR public.lovecember_calendar(test_key, 'mine', gift_author => 'margo') @> '[{"day":7}]'::jsonb THEN
    RAISE EXCEPTION 'Personal lists must contain only the selected author';
  END IF;
  BEGIN
    PERFORM public.lovecember_calendar(test_key, 'open', 7, expected_gift_id => original_id);
    RAISE EXCEPTION 'A stale open unwrapped the replacement gift';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;

  response := public.lovecember_calendar(test_key, 'list');
  IF NOT response @> '[{"day":7,"status":"sealed","gift":null}]'::jsonb THEN
    RAISE EXCEPTION 'The replacement must remain sealed after a stale open';
  END IF;

  SELECT (item->>'gift_id')::uuid INTO STRICT replacement_id
  FROM jsonb_array_elements(response) AS item
  WHERE item->>'day' = '7';
  IF replacement_id IS NULL OR replacement_id = original_id THEN
    RAISE EXCEPTION 'A replacement must have a new identity even if its text is unchanged';
  END IF;

  response := public.lovecember_calendar(test_key, 'open', 7, expected_gift_id => replacement_id);

  BEGIN
    PERFORM public.lovecember_calendar(test_key, 'delete', 7, expected_gift_id => original_id);
    RAISE EXCEPTION 'A stale deletion removed a replacement gift';
  EXCEPTION WHEN SQLSTATE 'PT409' THEN NULL;
  END;

  IF NOT public.lovecember_calendar(test_key, 'list') @> jsonb_build_array(response) THEN
    RAISE EXCEPTION 'The replacement gift must remain present';
  END IF;
END $$;
ROLLBACK;
