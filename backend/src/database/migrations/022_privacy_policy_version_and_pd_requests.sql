-- Версия политики конфиденциальности при согласии (152-ФЗ: фиксация объёма согласия)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS privacy_policy_version VARCHAR(50) NULL;

COMMENT ON COLUMN users.privacy_policy_version IS 'Версия политики конфиденциальности на момент принятия (152-ФЗ). Храним до отзыва согласия/удаления данных.';

-- Запросы субъекта ПДн (152-ФЗ: право на доступ и удаление). Обработка может быть ручной.
CREATE TABLE IF NOT EXISTS pd_subject_requests (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_type VARCHAR(20) NOT NULL CHECK (request_type IN ('export', 'deletion')),
  status VARCHAR(20) NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted', 'processing', 'completed', 'rejected')),
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ NULL,
  notes TEXT NULL
);

CREATE INDEX IF NOT EXISTS idx_pd_subject_requests_user_id ON pd_subject_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_pd_subject_requests_status ON pd_subject_requests(status);

COMMENT ON TABLE pd_subject_requests IS '152-ФЗ: запросы субъекта на выгрузку данных или удаление. Обработка — ручная или по процессу оператора.';
