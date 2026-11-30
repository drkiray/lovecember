BEGIN;

CREATE SCHEMA IF NOT EXISTS lovecember_private;
REVOKE ALL ON SCHEMA lovecember_private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS lovecember_private.access (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  key_hash bytea NOT NULL CHECK (octet_length(key_hash) = 32)
);

ALTER TABLE lovecember_private.access
  ADD COLUMN IF NOT EXISTS pin_set boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS lovecember_private.gifts (
  day integer PRIMARY KEY CHECK (day BETWEEN 1 AND 31),
  gift text NOT NULL CHECK (char_length(gift) BETWEEN 1 AND 160 AND gift !~ '[\r\n]'),
  opened_at timestamptz
);

ALTER TABLE lovecember_private.gifts
  ADD COLUMN IF NOT EXISTS gift_id uuid NOT NULL DEFAULT gen_random_uuid();

ALTER TABLE lovecember_private.gifts
  ADD COLUMN IF NOT EXISTS author text CHECK (author IN ('owner', 'margo')),
  ADD COLUMN IF NOT EXISTS completed boolean NOT NULL DEFAULT false;

REVOKE ALL ON ALL TABLES IN SCHEMA lovecember_private FROM PUBLIC, anon, authenticated;

-- Replace the previous signature while keeping its named arguments compatible.
DROP FUNCTION IF EXISTS public.lovecember_calendar(text, text, integer, text);
DROP FUNCTION IF EXISTS public.lovecember_calendar(text, text, integer, text, uuid);
DROP FUNCTION IF EXISTS public.lovecember_calendar(text, text, integer, text, uuid, text);
CREATE OR REPLACE FUNCTION public.lovecember_calendar(
  access_key text,
  action text,
  target_day integer DEFAULT NULL,
  gift_text text DEFAULT NULL,
  expected_gift_id uuid DEFAULT NULL,
  new_pin text DEFAULT NULL,
  gift_author text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  entry lovecember_private.gifts%ROWTYPE;
  clean_gift text;
  pin_hash bytea;
  using_pin boolean;
BEGIN
  IF action = 'access_status' THEN
    RETURN jsonb_build_object('mode', COALESCE((
      SELECT CASE WHEN pin_set THEN 'login' ELSE 'migrate' END
      FROM lovecember_private.access
    ), 'setup'));
  END IF;

  IF action = 'set_pin' THEN
    IF new_pin IS NULL OR new_pin !~ '^[0-9]{4}$' THEN
      RAISE SQLSTATE 'PT400' USING MESSAGE = 'PIN must contain exactly four digits';
    END IF;

    pin_hash := sha256(convert_to(new_pin, 'UTF8'));
    UPDATE lovecember_private.access SET key_hash = pin_hash, pin_set = true
    WHERE NOT pin_set AND access_key ~* '^[0-9a-f]{64}$'
      AND key_hash = sha256(convert_to(lower(access_key), 'UTF8'));

    IF NOT FOUND THEN
      INSERT INTO lovecember_private.access (key_hash, pin_set) VALUES (pin_hash, true)
      ON CONFLICT (singleton) DO NOTHING;
      IF NOT FOUND THEN
        IF EXISTS (SELECT 1 FROM lovecember_private.access WHERE pin_set) THEN
          RAISE SQLSTATE 'PT409' USING MESSAGE = 'Calendar PIN is already set';
        END IF;
        RAISE SQLSTATE 'PT401' USING MESSAGE = 'Calendar access denied';
      END IF;
    END IF;

    access_key := new_pin;
    action := 'list';
  END IF;

  SELECT pin_set INTO using_pin FROM lovecember_private.access
  WHERE key_hash = sha256(convert_to(lower(access_key), 'UTF8'))
    AND (CASE WHEN pin_set THEN access_key ~ '^[0-9]{4}$' ELSE access_key ~* '^[0-9a-f]{64}$' END);
  IF NOT FOUND THEN
    RAISE SQLSTATE 'PT401' USING MESSAGE = 'Calendar access denied';
  END IF;

  IF action = 'list' THEN
    RETURN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day', day,
        'status', CASE WHEN opened_at IS NULL THEN 'sealed' ELSE 'opened' END,
        'gift', CASE WHEN opened_at IS NOT NULL THEN gift END,
        'gift_id', gift_id,
        'completed', completed,
        'author', author
      ) ORDER BY day)
      FROM lovecember_private.gifts
    ), '[]'::jsonb);
  END IF;

  IF action = 'mine' THEN
    IF gift_author IS NULL OR gift_author NOT IN ('owner', 'margo') THEN
      RAISE SQLSTATE 'PT400' USING MESSAGE = 'Choose an author';
    END IF;
    RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('day', day, 'gift', gift, 'completed', completed) ORDER BY day) FROM lovecember_private.gifts WHERE author = gift_author), '[]'::jsonb);
  END IF;

  IF target_day IS NULL OR target_day NOT BETWEEN 1 AND 31 THEN
    RAISE SQLSTATE 'PT400' USING MESSAGE = 'Invalid December day';
  END IF;

  IF action = 'seal' THEN
    clean_gift := btrim(gift_text);
    IF clean_gift IS NULL OR char_length(clean_gift) NOT BETWEEN 1 AND 160
      OR gift_text ~ '[\r\n]' OR clean_gift !~ '[^[:space:]]' THEN
      RAISE SQLSTATE 'PT400' USING MESSAGE = 'A gift must be one nonempty line of up to 160 characters';
    END IF;

    IF gift_author IS NOT NULL AND gift_author NOT IN ('owner', 'margo') THEN
      RAISE SQLSTATE 'PT400' USING MESSAGE = 'Invalid author';
    END IF;
    INSERT INTO lovecember_private.gifts (day, gift, author) VALUES (target_day, clean_gift, gift_author)
    ON CONFLICT (day) DO NOTHING;
    IF NOT FOUND THEN
      RAISE SQLSTATE 'PT409' USING MESSAGE = 'This day already has a gift';
    END IF;
    RETURN jsonb_build_object('day', target_day, 'status', 'sealed', 'gift', NULL);
  END IF;

  IF action = 'open' THEN
    IF using_pin AND expected_gift_id IS NULL THEN
      RAISE SQLSTATE 'PT400' USING MESSAGE = 'Missing gift identifier';
    END IF;

    UPDATE lovecember_private.gifts
    SET opened_at = COALESCE(opened_at, now())
    WHERE day = target_day AND (expected_gift_id IS NULL OR gift_id = expected_gift_id)
    RETURNING * INTO entry;
    IF NOT FOUND THEN
      IF EXISTS (SELECT 1 FROM lovecember_private.gifts WHERE day = target_day) THEN
        RAISE SQLSTATE 'PT409' USING MESSAGE = 'This day no longer has the selected gift';
      END IF;
      RAISE SQLSTATE 'PT404' USING MESSAGE = 'This day has no gift';
    END IF;
    RETURN jsonb_build_object('day', entry.day, 'status', 'opened', 'gift', entry.gift, 'gift_id', entry.gift_id, 'completed', entry.completed, 'author', entry.author);
  END IF;

  IF action = 'assign_author' THEN
    IF expected_gift_id IS NULL OR gift_author IS NULL OR gift_author NOT IN ('owner', 'margo') THEN
      RAISE SQLSTATE 'PT400' USING MESSAGE = 'Choose an author';
    END IF;
    UPDATE lovecember_private.gifts SET author = gift_author
    WHERE day = target_day AND gift_id = expected_gift_id AND author IS NULL AND opened_at IS NOT NULL RETURNING * INTO entry;
    IF NOT FOUND THEN RAISE SQLSTATE 'PT409' USING MESSAGE = 'Gift changed or already has an author'; END IF;
    RETURN jsonb_build_object('day', entry.day, 'status', 'opened', 'gift', entry.gift, 'gift_id', entry.gift_id, 'completed', entry.completed, 'author', entry.author);
  END IF;

  IF action = 'complete' THEN
    IF expected_gift_id IS NULL THEN
      RAISE SQLSTATE 'PT400' USING MESSAGE = 'Missing gift identifier';
    END IF;
    UPDATE lovecember_private.gifts SET completed = true
    WHERE day = target_day AND gift_id = expected_gift_id AND opened_at IS NOT NULL
    RETURNING * INTO entry;
    IF NOT FOUND THEN
      RAISE SQLSTATE 'PT409' USING MESSAGE = 'This day no longer has the opened gift';
    END IF;
    RETURN jsonb_build_object('day', entry.day, 'status', 'opened', 'gift', entry.gift, 'gift_id', entry.gift_id, 'completed', entry.completed, 'author', entry.author);
  END IF;

  IF action = 'delete' THEN
    IF expected_gift_id IS NULL THEN
      RAISE SQLSTATE 'PT400' USING MESSAGE = 'Missing gift identifier';
    END IF;

    DELETE FROM lovecember_private.gifts
    WHERE day = target_day AND gift_id = expected_gift_id AND opened_at IS NOT NULL;
    IF NOT FOUND AND EXISTS (SELECT 1 FROM lovecember_private.gifts WHERE day = target_day) THEN
      RAISE SQLSTATE 'PT409' USING MESSAGE = 'This day no longer has the opened gift';
    END IF;
    RETURN jsonb_build_object('day', target_day, 'status', 'empty', 'gift', NULL);
  END IF;

  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Invalid calendar action';
END;
$$;

REVOKE ALL ON FUNCTION public.lovecember_calendar(text, text, integer, text, uuid, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lovecember_calendar(text, text, integer, text, uuid, text, text) TO anon;

NOTIFY pgrst, 'reload schema';

COMMIT;
