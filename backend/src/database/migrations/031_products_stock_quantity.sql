-- Migration 031: stock quantity for admin inventory control
ALTER TABLE products
ADD COLUMN IF NOT EXISTS stock_quantity INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'check_products_stock_quantity_non_negative'
  ) THEN
    ALTER TABLE products
    ADD CONSTRAINT check_products_stock_quantity_non_negative
    CHECK (stock_quantity IS NULL OR stock_quantity >= 0);
  END IF;
END
$$;
