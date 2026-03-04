-- Migration 032: product cost price for gross profit analytics
ALTER TABLE products
ADD COLUMN IF NOT EXISTS cost_price DECIMAL(10, 2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'check_products_cost_price_non_negative'
  ) THEN
    ALTER TABLE products
    ADD CONSTRAINT check_products_cost_price_non_negative
    CHECK (cost_price IS NULL OR cost_price >= 0);
  END IF;
END
$$;
