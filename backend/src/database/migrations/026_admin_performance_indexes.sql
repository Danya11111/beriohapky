-- Admin panel performance: indexes for users list, analytics, export.
-- users.created_at: filter/sort by registration date
-- orders.source: filter by source, analytics by source
CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_source ON orders(source) WHERE source IS NOT NULL;
