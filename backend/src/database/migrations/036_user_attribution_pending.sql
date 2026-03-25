-- Persistent Telegram deep-link attribution fallback.
-- Allows restoring source when Mini App is opened without start_param.

ALTER TABLE users ADD COLUMN IF NOT EXISTS initial_source VARCHAR(50) DEFAULT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_source_param VARCHAR(50) DEFAULT NULL;

COMMENT ON COLUMN users.initial_source IS 'Первичный source пользователя (фиксируется один раз, не перезаписывается).';
COMMENT ON COLUMN users.last_source_param IS 'Последний известный source/start_param из deep link или fallback.';

CREATE TABLE IF NOT EXISTS telegram_start_payloads (
  id BIGSERIAL PRIMARY KEY,
  telegram_id BIGINT NOT NULL,
  source_code VARCHAR(50) NOT NULL,
  origin VARCHAR(32) NOT NULL DEFAULT 'deeplink_start',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_telegram_start_payloads_telegram_id
  ON telegram_start_payloads (telegram_id);

CREATE INDEX IF NOT EXISTS idx_telegram_start_payloads_expires_at
  ON telegram_start_payloads (expires_at);

COMMENT ON TABLE telegram_start_payloads IS 'Pending источники атрибуции из /start для восстановления в Mini App init.';
COMMENT ON COLUMN telegram_start_payloads.telegram_id IS 'Telegram user id.';
COMMENT ON COLUMN telegram_start_payloads.source_code IS 'Нормализованный start/source код.';
COMMENT ON COLUMN telegram_start_payloads.origin IS 'Источник записи (deeplink_start/inline/menu/unknown).';
COMMENT ON COLUMN telegram_start_payloads.expires_at IS 'Срок жизни pending source.';
COMMENT ON COLUMN telegram_start_payloads.consumed_at IS 'Когда pending source был использован.';
