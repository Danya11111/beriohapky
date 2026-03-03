-- Posiflora customers: normalized phone for matching users without API lookup
ALTER TABLE posiflora_customers
  ADD COLUMN IF NOT EXISTS phone_normalized VARCHAR(50);

CREATE INDEX IF NOT EXISTS idx_posiflora_customers_phone_normalized
  ON posiflora_customers(phone_normalized)
  WHERE phone_normalized IS NOT NULL AND TRIM(phone_normalized) <> '';
