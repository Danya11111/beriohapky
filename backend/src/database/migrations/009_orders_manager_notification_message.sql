-- Сохранение chat_id и message_id сообщения «Ожидание оплаты» в группе менеджеров
-- для кнопки «Отменить заказ» и её автоматического скрытия через 2 часа
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS manager_notification_chat_id BIGINT,
  ADD COLUMN IF NOT EXISTS manager_notification_message_id INTEGER;
