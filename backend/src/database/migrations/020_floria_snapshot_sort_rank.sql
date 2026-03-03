-- Порядок товаров в каталоге задаётся админкой Floria (sortBy[sortby]=rank).
-- sort_rank заполняется при синхронизации из Floria и сохраняет порядок массива ответа API.
ALTER TABLE floria_products_snapshot
  ADD COLUMN IF NOT EXISTS sort_rank INTEGER;

-- Исходный порядок для уже существующих строк (по floria_id), чтобы до первой синхронизации порядок был стабильным.
UPDATE floria_products_snapshot
SET sort_rank = sub.rn
FROM (
  SELECT floria_id, ROW_NUMBER() OVER (ORDER BY floria_id) AS rn
  FROM floria_products_snapshot
) sub
WHERE floria_products_snapshot.floria_id = sub.floria_id AND floria_products_snapshot.sort_rank IS NULL;

CREATE INDEX IF NOT EXISTS idx_floria_products_snapshot_sort_rank
  ON floria_products_snapshot (sort_rank) WHERE sort_rank IS NOT NULL;

COMMENT ON COLUMN floria_products_snapshot.sort_rank IS 'Порядок из админки Floria (rank); заполняется при синхронизации.';
