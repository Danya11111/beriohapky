-- Время создания заказа в UTC, чтобы в Posiflora отображалось корректно (без сдвига +3ч).
-- Существующие значения считаем московским временем и переводим в UTC.
ALTER TABLE orders
  ALTER COLUMN created_at TYPE TIMESTAMPTZ
  USING (created_at AT TIME ZONE 'Europe/Moscow');
