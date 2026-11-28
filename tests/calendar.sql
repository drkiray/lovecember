-- Run only in a test database after supabase/setup.sql. Changes roll back.
BEGIN;

INSERT INTO lovecember_private.access (singleton, key_hash)
VALUES (true, sha256(convert_to(repeat('c', 64), 'UTF8')))
ON CONFLICT (singleton) DO UPDATE SET key_hash = EXCLUDED.key_hash;
DELETE FROM lovecember_private.gifts WHERE day = 7;

SET LOCAL ROLE anon;
DO $$
DECLARE
  test_key text := repeat('c', 64);
  response jsonb;
BEGIN
  BEGIN
    PERFORM public.lovecember_calendar(repeat('d', 64), 'list');
    RAISE EXCEPTION 'Invalid key allowed access';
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

  response := public.lovecember_calendar(test_key, 'open', 7);
  IF response IS DISTINCT FROM '{"day":7,"status":"opened","gift":"Ужин при свечах"}'::jsonb THEN
    RAISE EXCEPTION 'Opening must reveal the original gift: %', response;
  END IF;

  IF public.lovecember_calendar(test_key, 'open', 7) IS DISTINCT FROM response THEN
    RAISE EXCEPTION 'Opening again must return the same gift';
  END IF;

  IF NOT public.lovecember_calendar(test_key, 'list') @> jsonb_build_array(response) THEN
    RAISE EXCEPTION 'A fresh client must see the opened gift';
  END IF;
END $$;
ROLLBACK;
