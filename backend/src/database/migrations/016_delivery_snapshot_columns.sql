-- Delivery snapshot: store delivery conditions at order creation time.
-- Forward-only; no drops/renames; existing orders keep NULL for new columns.

-- Snapshot columns (all nullable for backward compatibility)
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS delivery_zone_name TEXT,
  ADD COLUMN IF NOT EXISTS delivery_cost_rub INTEGER,
  ADD COLUMN IF NOT EXISTS delivery_extra_cost_rub INTEGER,
  ADD COLUMN IF NOT EXISTS delivery_is_after_hours BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS delivery_requires_manager_approval BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS delivery_earliest_datetime TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS delivery_requested_datetime TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS delivery_calculation_reason TEXT;

-- Comments
COMMENT ON COLUMN orders.delivery_zone_name IS 'Snapshot: resolved zone name at order creation (e.g. Чебоксары, Другие районы)';
COMMENT ON COLUMN orders.delivery_cost_rub IS 'Snapshot: zone delivery cost in RUB at order creation';
COMMENT ON COLUMN orders.delivery_extra_cost_rub IS 'Snapshot: after-hours extra cost in RUB at order creation';
COMMENT ON COLUMN orders.delivery_is_after_hours IS 'Snapshot: whether requested slot was after hours at order creation';
COMMENT ON COLUMN orders.delivery_requires_manager_approval IS 'Snapshot: whether delivery required manager approval at order creation';
COMMENT ON COLUMN orders.delivery_earliest_datetime IS 'Snapshot: earliest allowed delivery moment (Moscow) at order creation';
COMMENT ON COLUMN orders.delivery_requested_datetime IS 'Snapshot: customer-requested delivery moment (Moscow) at order creation';
COMMENT ON COLUMN orders.delivery_calculation_reason IS 'Snapshot: short reason/explanation from delivery calculation at order creation';

-- Lightweight constraints (only when NOT NULL to allow legacy rows)
ALTER TABLE orders
  DROP CONSTRAINT IF EXISTS check_delivery_cost_rub_non_negative;
ALTER TABLE orders
  ADD CONSTRAINT check_delivery_cost_rub_non_negative
  CHECK (delivery_cost_rub IS NULL OR delivery_cost_rub >= 0);

ALTER TABLE orders
  DROP CONSTRAINT IF EXISTS check_delivery_extra_cost_rub_non_negative;
ALTER TABLE orders
  ADD CONSTRAINT check_delivery_extra_cost_rub_non_negative
  CHECK (delivery_extra_cost_rub IS NULL OR delivery_extra_cost_rub >= 0);
