-- Один клиент (Telegram ID) = одна тема: привязка по telegram_id для переиспользования
ALTER TABLE manager_order_topics
  ADD COLUMN IF NOT EXISTS telegram_id BIGINT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_manager_order_topics_chat_telegram
  ON manager_order_topics (group_chat_id, telegram_id)
  WHERE telegram_id IS NOT NULL;
