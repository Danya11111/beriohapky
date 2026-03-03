-- Floria sales counter (admin UI "Продано").
-- Floria API provides number_sales per product; we store it in snapshot for sorting "All products".
ALTER TABLE floria_products_snapshot
  ADD COLUMN IF NOT EXISTS number_sales INTEGER;

CREATE INDEX IF NOT EXISTS idx_floria_products_snapshot_number_sales
  ON floria_products_snapshot (number_sales) WHERE number_sales IS NOT NULL;

COMMENT ON COLUMN floria_products_snapshot.number_sales IS 'Количество продаж из Floria (number_sales); заполняется при синхронизации.';

