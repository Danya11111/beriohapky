-- «Хит продаж» из админки Floria (product.popular = 1). Заполняется при синхронизации.
ALTER TABLE floria_products_snapshot
  ADD COLUMN IF NOT EXISTS is_hit BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_floria_products_snapshot_is_hit
  ON floria_products_snapshot (is_hit) WHERE is_hit = true;

COMMENT ON COLUMN floria_products_snapshot.is_hit IS 'Хит продаж из Floria (popular); заполняется при синхронизации.';
