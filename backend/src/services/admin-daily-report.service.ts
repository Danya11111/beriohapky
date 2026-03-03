/**
 * CHANGE: Daily report data aggregation (for cron send + preview/dry-run). No PII in preview response.
 */
import { db } from '../database/connection';
import { getPeriodMetrics, getTop10Clients } from './admin-analytics.service';
import { getYesterdayRevenue, getYesterdayForecast } from './revenue-forecast.service';

const VALID_ORDERS = ` AND created_at <= NOW() AND total >= 0 AND status IS NOT NULL`;

export async function getDailyReportData(yesterdayYmd: string) {
  const [metrics, actual, forecast, topSourcesRows, topClients] = await Promise.all([
    getPeriodMetrics(yesterdayYmd, yesterdayYmd),
    getYesterdayRevenue(),
    getYesterdayForecast(),
    db.query<{ source: string | null; count: string }>(
      `SELECT COALESCE(source, 'unknown') AS source, COUNT(*)::text AS count
       FROM orders
       WHERE (created_at AT TIME ZONE 'Europe/Moscow')::date = $1::date ${VALID_ORDERS}
       GROUP BY source ORDER BY COUNT(*) DESC LIMIT 5`,
      [yesterdayYmd]
    ),
    getTop10Clients().then((list) => list.slice(0, 5)),
  ]);
  return {
    date: yesterdayYmd,
    metrics,
    actual,
    forecast,
    topSourcesRows,
    topClients,
  };
}

/** Dry-run/preview: same data, summary only (no PII). */
export async function getDailyReportPreview(yesterdayYmd: string) {
  const data = await getDailyReportData(yesterdayYmd);
  const orderCount = data.metrics?.orderCount ?? 0;
  const avgCheck = orderCount > 0 ? (data.metrics?.revenue ?? 0) / orderCount : 0;
  return {
    date: data.date,
    newUsers: data.metrics?.newUsers ?? 0,
    orderCount,
    revenue: data.actual,
    revenueForecast: data.forecast.value,
    avgCheck,
    topSourcesCount: data.topSourcesRows.rows.length,
    topClientsCount: data.topClients.length,
  };
}
