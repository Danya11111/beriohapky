-- «Добавлен на сайт» из админки Floria: показывать в мини-апп только товары с published = true.
ALTER TABLE floria_products_snapshot
  ADD COLUMN IF NOT EXISTS published BOOLEAN NOT NULL DEFAULT false;

-- Сохраняем текущее поведение: существующие товары остаются видимыми до первой синхронизации Floria.
UPDATE floria_products_snapshot SET published = true WHERE published = false;

CREATE INDEX IF NOT EXISTS idx_floria_products_snapshot_published
  ON floria_products_snapshot (published) WHERE published = true;
