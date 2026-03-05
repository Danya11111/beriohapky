-- Источник трафика пользователя (из start-параметра при первом переходе)
ALTER TABLE users ADD COLUMN IF NOT EXISTS source VARCHAR(50) DEFAULT NULL;

COMMENT ON COLUMN users.source IS 'Источник трафика: vk, tg, rsya и т.п. из ?start= при первом переходе в бота.';
