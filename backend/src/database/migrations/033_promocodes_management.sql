-- Migration 033: internal promocodes management for admin panel
CREATE TABLE IF NOT EXISTS promocodes (
  id SERIAL PRIMARY KEY,
  code VARCHAR(64) NOT NULL UNIQUE,
  description TEXT,
  discount_type VARCHAR(20) NOT NULL DEFAULT 'percent',
  discount_value DECIMAL(10, 2) NOT NULL,
  min_order_sum DECIMAL(10, 2) NOT NULL DEFAULT 0,
  usage_limit INTEGER,
  usage_count INTEGER NOT NULL DEFAULT 0,
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT check_promocodes_discount_type
    CHECK (discount_type IN ('percent', 'fixed')),
  CONSTRAINT check_promocodes_discount_value
    CHECK (discount_value > 0),
  CONSTRAINT check_promocodes_percent_value
    CHECK (discount_type <> 'percent' OR discount_value <= 100),
  CONSTRAINT check_promocodes_min_order_sum
    CHECK (min_order_sum >= 0),
  CONSTRAINT check_promocodes_usage_limit
    CHECK (usage_limit IS NULL OR usage_limit >= 1),
  CONSTRAINT check_promocodes_usage_count
    CHECK (usage_count >= 0),
  CONSTRAINT check_promocodes_dates
    CHECK (starts_at IS NULL OR ends_at IS NULL OR starts_at <= ends_at)
);

CREATE INDEX IF NOT EXISTS idx_promocodes_active_code
  ON promocodes (is_active, code);

