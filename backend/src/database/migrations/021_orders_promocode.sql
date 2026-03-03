-- Промокод по заказу (source of truth — Floria; при создании заказа повторно проверяется).
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS promocode_code VARCHAR(64),
  ADD COLUMN IF NOT EXISTS promocode_discount_type VARCHAR(20),
  ADD COLUMN IF NOT EXISTS promocode_discount_amount DECIMAL(10, 2);

COMMENT ON COLUMN orders.promocode_code IS 'Код промокода из Floria';
COMMENT ON COLUMN orders.promocode_discount_type IS 'percent | fixed';
COMMENT ON COLUMN orders.promocode_discount_amount IS 'Сумма скидки по промокоду (руб)';
