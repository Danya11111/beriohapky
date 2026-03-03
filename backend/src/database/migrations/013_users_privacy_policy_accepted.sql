-- Согласие с политикой конфиденциальности (обязательно перед использованием бота)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS privacy_policy_accepted_at TIMESTAMPTZ NULL;

COMMENT ON COLUMN users.privacy_policy_accepted_at IS 'Когда пользователь нажал «Согласен» с политикой конфиденциальности; NULL — не дал согласие, функционал недоступен';
