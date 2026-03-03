-- Тема в группе заказов на каждого клиента (по телефону); все уведомления по заказу — в эту тему
CREATE TABLE IF NOT EXISTS manager_order_topics (
  id SERIAL PRIMARY KEY,
  group_chat_id BIGINT NOT NULL,
  client_phone_normalized VARCHAR(32) NOT NULL,
  topic_name VARCHAR(255) NOT NULL,
  message_thread_id INTEGER NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_manager_order_topics_chat_phone
  ON manager_order_topics (group_chat_id, client_phone_normalized);

-- В какую тему отправлено уведомление о заказе (для чека/отмены — в ту же тему)
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS manager_notification_thread_id INTEGER;
