-- 152-ФЗ: ПДн хранятся только в зашифрованном виде (AES-256-GCM). Ключи только из ENV.
-- Миграция подготавливает колонки: TEXT для encrypted payload, search hash для поиска по телефону/email.

-- users: чувствительные поля — TEXT (храним JSON {v,iv,data,tag}); поиск по hash
ALTER TABLE users
  ALTER COLUMN name TYPE TEXT USING name::TEXT,
  ALTER COLUMN phone TYPE TEXT USING phone::TEXT,
  ALTER COLUMN email TYPE TEXT USING email::TEXT;

ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_search_hash VARCHAR(64);
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_search_hash VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_users_phone_search_hash ON users(phone_search_hash) WHERE phone_search_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_email_search_hash ON users(email_search_hash) WHERE email_search_hash IS NOT NULL;

COMMENT ON COLUMN users.phone_search_hash IS 'sha256(salt+canonical_phone) для поиска; значение телефона только в зашифрованном виде в phone';
COMMENT ON COLUMN users.email_search_hash IS 'sha256(salt+canonical_email) для поиска; значение только в зашифрованном виде в email';

-- orders: чувствительные поля — TEXT (encrypted)
ALTER TABLE orders
  ALTER COLUMN customer_name TYPE TEXT USING customer_name::TEXT,
  ALTER COLUMN customer_phone TYPE TEXT USING customer_phone::TEXT,
  ALTER COLUMN customer_email TYPE TEXT USING customer_email::TEXT,
  ALTER COLUMN comment TYPE TEXT USING comment::TEXT,
  ALTER COLUMN recipient_name TYPE TEXT USING recipient_name::TEXT,
  ALTER COLUMN recipient_phone TYPE TEXT USING recipient_phone::TEXT,
  ALTER COLUMN card_text TYPE TEXT USING card_text::TEXT;

-- delivery_address: был JSONB, храним encrypted JSON string в TEXT
ALTER TABLE orders ADD COLUMN IF NOT EXISTS delivery_address_encrypted TEXT;
COMMENT ON COLUMN orders.delivery_address_encrypted IS '152-ФЗ: зашифрованный JSON адреса доставки. delivery_address (JSONB) оставляем для обратной совместимости до перехода.';

-- manager_order_topics: поиск по hash телефона (plaintext не храним)
ALTER TABLE manager_order_topics ALTER COLUMN client_phone_normalized DROP NOT NULL;
ALTER TABLE manager_order_topics ADD COLUMN IF NOT EXISTS client_phone_search_hash VARCHAR(64);
CREATE UNIQUE INDEX IF NOT EXISTS idx_manager_order_topics_chat_phone_hash
  ON manager_order_topics (group_chat_id, client_phone_search_hash) WHERE client_phone_search_hash IS NOT NULL;

COMMENT ON COLUMN manager_order_topics.client_phone_search_hash IS 'sha256(salt+normalized_phone) для поиска темы; plaintext телефона не храним';
