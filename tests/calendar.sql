BEGIN;
DELETE FROM lovecember_private.gifts;
DELETE FROM lovecember_private.access;
INSERT INTO lovecember_private.access (key_hash, strong_key) VALUES (sha256(convert_to('Abc_0123456789-0123456789-01234x', 'UTF8')), true);
INSERT INTO lovecember_private.gifts(day, gift, author, opened_at, completed) VALUES (5, 'Существующий подарок', 'margo', now(), true), (6, 'Запечатанный подарок', 'owner', null, false);
SET LOCAL ROLE anon;
DO $$
DECLARE key text := 'Abc_0123456789-0123456789-01234x'; result jsonb;
BEGIN
  BEGIN PERFORM public.lovecember_calendar('1234', 'list'); RAISE EXCEPTION 'PIN still works'; EXCEPTION WHEN SQLSTATE 'PT401' THEN NULL; END;
  BEGIN PERFORM public.lovecember_calendar(lower(key), 'list'); RAISE EXCEPTION 'Password case ignored'; EXCEPTION WHEN SQLSTATE 'PT401' THEN NULL; END;
  BEGIN PERFORM public.lovecember_calendar(NULL, 'set_pin', new_pin => '1234'); RAISE EXCEPTION 'Anonymous reset allowed'; EXCEPTION WHEN SQLSTATE 'PT401' THEN NULL; END;
  result := public.lovecember_calendar(key, 'list');
  IF NOT result @> '[{"day":5,"gift":"Существующий подарок","completed":true},{"day":6,"gift":null,"status":"sealed"}]'::jsonb THEN RAISE EXCEPTION 'Existing gifts missing or sealed text exposed'; END IF;
  IF NOT public.lovecember_calendar(key, 'mine', gift_author => 'owner') @> '[{"day":6,"gift":"Запечатанный подарок"}]'::jsonb THEN RAISE EXCEPTION 'Personal list lost'; END IF;
END $$;
ROLLBACK;
