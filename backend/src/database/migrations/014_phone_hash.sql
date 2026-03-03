-- Phone hash for O(1) lookup: djb2 hash of canonical 10-digit phone
-- Matches backend/src/utils/phone.ts phoneHash()

-- djb2 hash (unsigned 32-bit) for canonical phone string
CREATE OR REPLACE FUNCTION djb2_phone_hash(s TEXT) RETURNS BIGINT AS $$
DECLARE
  h BIGINT := 5381;
  i INT;
  c INT;
BEGIN
  IF s IS NULL OR trim(s) = '' THEN RETURN NULL; END IF;
  FOR i IN 1..length(s) LOOP
    c := ascii(substring(s from i for 1));
    h := (h * 33 + c) & 4294967295;
  END LOOP;
  RETURN h;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- posiflora_customers: add phone_hash
ALTER TABLE posiflora_customers
  ADD COLUMN IF NOT EXISTS phone_hash BIGINT;

UPDATE posiflora_customers
  SET phone_hash = djb2_phone_hash(phone_normalized)
  WHERE phone_normalized IS NOT NULL AND trim(phone_normalized) <> '' AND (phone_hash IS NULL OR phone_hash = 0);

CREATE INDEX IF NOT EXISTS idx_posiflora_customers_phone_hash
  ON posiflora_customers(phone_hash)
  WHERE phone_hash IS NOT NULL;

-- users: add phone_hash (optional, for future linking)
-- RF: 11 digits starting with 7 or 8 → drop first digit
CREATE OR REPLACE FUNCTION normalize_phone_rf(phone TEXT) RETURNS TEXT AS $$
DECLARE
  digits TEXT;
BEGIN
  IF phone IS NULL OR trim(phone) = '' THEN RETURN NULL; END IF;
  digits := regexp_replace(trim(phone), '\D', '', 'g');
  IF length(digits) = 11 AND (left(digits, 1) = '7' OR left(digits, 1) = '8') THEN
    RETURN substring(digits from 2);
  END IF;
  RETURN CASE WHEN length(digits) > 0 THEN digits ELSE NULL END;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS phone_hash BIGINT;

UPDATE users
  SET phone_hash = djb2_phone_hash(normalize_phone_rf(phone))
  WHERE phone IS NOT NULL AND trim(phone) <> '' AND (phone_hash IS NULL OR phone_hash = 0);

CREATE INDEX IF NOT EXISTS idx_users_phone_hash
  ON users(phone_hash)
  WHERE phone_hash IS NOT NULL;
