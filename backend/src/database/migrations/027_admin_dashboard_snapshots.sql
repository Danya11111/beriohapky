-- CHANGE: daily dashboard snapshot for historical analytics (optional UI)
CREATE TABLE IF NOT EXISTS admin_dashboard_snapshots (
  snapshot_date DATE NOT NULL PRIMARY KEY,
  metrics_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE admin_dashboard_snapshots IS 'Daily snapshot of dashboard metrics; filled by cron or job.';
