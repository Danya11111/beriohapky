-- After-hours extra cost and manager approval flag for orders
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS delivery_extra_cost DECIMAL(10, 2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS requires_manager_approval BOOLEAN DEFAULT false;

COMMENT ON COLUMN orders.delivery_extra_cost IS 'Extra cost in RUB for after-hours delivery';
COMMENT ON COLUMN orders.requires_manager_approval IS 'True if delivery zone or after-hours requires manager approval';
