BEGIN;

CREATE SCHEMA IF NOT EXISTS lovecember_private;
REVOKE ALL ON SCHEMA lovecember_private FROM PUBLIC, anon, authenticated;

CREATE TABLE IF NOT EXISTS lovecember_private.access (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  key_hash bytea NOT NULL CHECK (octet_length(key_hash) = 32)
);

CREATE TABLE IF NOT EXISTS lovecember_private.gifts (
  day integer PRIMARY KEY CHECK (day BETWEEN 1 AND 31),
  gift text NOT NULL CHECK (char_length(gift) BETWEEN 1 AND 160 AND gift !~ '[\r\n]'),
  opened_at timestamptz
);

REVOKE ALL ON ALL TABLES IN SCHEMA lovecember_private FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.lovecember_calendar(
  access_key text,
  action text,
  target_day integer DEFAULT NULL,
  gift_text text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  entry lovecember_private.gifts%ROWTYPE;
  clean_gift text;
BEGIN
  IF access_key IS NULL OR access_key !~* '^[0-9a-f]{64}$' OR NOT EXISTS (
    SELECT 1 FROM lovecember_private.access
    WHERE key_hash = sha256(convert_to(lower(access_key), 'UTF8'))
  ) THEN
    RAISE SQLSTATE 'PT401' USING MESSAGE = 'Calendar access denied';
  END IF;

  IF action = 'list' THEN
    RETURN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day', day,
        'status', CASE WHEN opened_at IS NULL THEN 'sealed' ELSE 'opened' END,
        'gift', CASE WHEN opened_at IS NOT NULL THEN gift END
      ) ORDER BY day)
      FROM lovecember_private.gifts
    ), '[]'::jsonb);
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

    INSERT INTO lovecember_private.gifts (day, gift) VALUES (target_day, clean_gift)
    ON CONFLICT (day) DO NOTHING;
    IF NOT FOUND THEN
      RAISE SQLSTATE 'PT409' USING MESSAGE = 'This day already has a gift';
    END IF;
    RETURN jsonb_build_object('day', target_day, 'status', 'sealed', 'gift', NULL);
  END IF;

  IF action = 'open' THEN
    UPDATE lovecember_private.gifts
    SET opened_at = COALESCE(opened_at, now())
    WHERE day = target_day
    RETURNING * INTO entry;
    IF NOT FOUND THEN
      RAISE SQLSTATE 'PT404' USING MESSAGE = 'This day has no gift';
    END IF;
    RETURN jsonb_build_object('day', entry.day, 'status', 'opened', 'gift', entry.gift);
  END IF;

  RAISE SQLSTATE 'PT400' USING MESSAGE = 'Invalid calendar action';
END;
$$;

REVOKE ALL ON FUNCTION public.lovecember_calendar(text, text, integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lovecember_calendar(text, text, integer, text) TO anon;

COMMIT;
