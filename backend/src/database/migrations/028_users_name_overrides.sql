-- CHANGE: optional display overrides for first/last/middle name (profile edit; Telegram identity unchanged)
ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name_override VARCHAR(120);
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_name_override VARCHAR(120);
ALTER TABLE users ADD COLUMN IF NOT EXISTS middle_name_override VARCHAR(120);
COMMENT ON COLUMN users.first_name_override IS 'Display first name if set; else from Telegram';
COMMENT ON COLUMN users.last_name_override IS 'Display last name if set; else from Telegram';
COMMENT ON COLUMN users.middle_name_override IS 'Optional patronymic (display only)';
