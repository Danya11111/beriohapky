-- Активность в теме заказа: для автозакрытия через 2 часа
ALTER TABLE manager_order_topics
  ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ DEFAULT NOW();

COMMENT ON COLUMN manager_order_topics.last_activity_at IS 'Последняя отправка сообщения в тему; темы закрываются через 2ч неактивности';

-- Отметка, что клиенту уже отправлено и закреплено сообщение про поддержку (после согласия с правилами)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS support_message_pinned_at TIMESTAMPTZ NULL;

COMMENT ON COLUMN users.support_message_pinned_at IS 'Когда клиенту отправлено и закреплено сообщение «Позвать менеджера» (один раз после согласия с правилами)';
