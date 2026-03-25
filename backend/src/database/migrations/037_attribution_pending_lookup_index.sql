-- Speed up pending source lookup in /api/users/me init flow.
CREATE INDEX IF NOT EXISTS idx_telegram_start_payloads_lookup_active
  ON telegram_start_payloads (telegram_id, created_at DESC)
  WHERE consumed_at IS NULL;
