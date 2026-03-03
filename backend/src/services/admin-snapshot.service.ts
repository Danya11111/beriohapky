/**
 * CHANGE: daily dashboard snapshot — store/retrieve by date for historical analytics.
 * Call saveDailySnapshot() from cron (e.g. once per day); GET /api/admin/analytics/snapshot?date= reads.
 */

import { db } from '../database/connection';

export async function getSnapshotByDate(snapshotDate: string): Promise<Record<string, unknown> | null> {
  const r = await db.query<{ metrics_json: unknown }>(
    `SELECT metrics_json FROM admin_dashboard_snapshots WHERE snapshot_date = $1::date`,
    [snapshotDate]
  );
  const row = r.rows[0];
  if (!row || row.metrics_json == null) return null;
  return row.metrics_json as Record<string, unknown>;
}

export async function saveSnapshot(snapshotDate: string, metricsJson: Record<string, unknown>): Promise<void> {
  await db.query(
    `INSERT INTO admin_dashboard_snapshots (snapshot_date, metrics_json)
     VALUES ($1::date, $2::jsonb)
     ON CONFLICT (snapshot_date) DO UPDATE SET metrics_json = EXCLUDED.metrics_json, created_at = NOW()`,
    [snapshotDate, JSON.stringify(metricsJson)]
  );
}
