/**
 * Admin analytics: all metrics calculated server-side.
 * Period comparison, ARPU, retention, cohort, funnel, etc.
 */

import { db } from '../database/connection';

// Data quality: exclude invalid orders
const VALID_ORDERS_FILTER = ` AND created_at <= NOW() AND total >= 0 AND status IS NOT NULL`;
// Paid orders only: for revenue, AOV, active clients, ARPU
export const PAID_ORDERS_FILTER =
  VALID_ORDERS_FILTER +
  ` AND (payment_status IN ('confirmed', 'paid') OR status IN ('completed', 'delivered', 'shipped', 'in_delivery', 'ready'))`;

export type PeriodRange = { from: string; to: string } | null;

export interface PeriodMetrics {
  newUsers: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  grossMarginPercent: number;
  orderCount: number;
  activeClients: number;
  revenuePerDayAvg: number;
  daysInPeriod: number;
}

export interface TopClient {
  userId: number;
  totalSum: number;
  telegramUsername: string | null;
}

export interface CohortRow {
  cohortMonth: string;
  cohortSize: number;
  repeatCount: number;
  repeatPercent: number;
}

export async function getPeriodMetrics(from: string | null, to: string | null): Promise<PeriodMetrics | null> {
  if (!from || !to) return null;
  const fromDate = from;
  const toDate = to;
  const daysInPeriod = Math.max(1, Math.ceil((new Date(toDate).getTime() - new Date(fromDate).getTime()) / (24 * 60 * 60 * 1000)) + 1);

  const r = await db.query<{
    new_users: string;
    revenue: string;
    cogs: string;
    order_count: string;
    active_clients: string;
  }>(
    `SELECT
       (SELECT COUNT(*) FROM users WHERE created_at::date >= $1::date AND created_at::date <= $2::date) AS new_users,
       (SELECT COALESCE(SUM(total), 0) FROM orders WHERE created_at::date >= $1::date AND created_at::date <= $2::date${PAID_ORDERS_FILTER}) AS revenue,
       (SELECT COALESCE(SUM(COALESCE(p.cost_price, 0) * oi.quantity), 0)
          FROM order_items oi
          JOIN orders o ON o.id = oi.order_id
          LEFT JOIN products p ON p.id = oi.product_id
         WHERE o.created_at::date >= $1::date
           AND o.created_at::date <= $2::date
           AND o.created_at <= NOW()
           AND o.total >= 0
           AND o.status IS NOT NULL
           AND (o.payment_status IN ('confirmed', 'paid') OR o.status IN ('completed', 'delivered', 'shipped', 'in_delivery', 'ready'))
       ) AS cogs,
       (SELECT COUNT(*) FROM orders WHERE created_at::date >= $1::date AND created_at::date <= $2::date${PAID_ORDERS_FILTER}) AS order_count,
       (SELECT COUNT(DISTINCT user_id) FROM orders WHERE user_id IS NOT NULL AND created_at::date >= $1::date AND created_at::date <= $2::date${PAID_ORDERS_FILTER}) AS active_clients`,
    [fromDate, toDate]
  );
  const row = r.rows[0];
  if (!row) return null;
  const revenue = parseFloat(row.revenue ?? '0') || 0;
  const cogs = parseFloat(row.cogs ?? '0') || 0;
  const grossProfit = revenue - cogs;
  const grossMarginPercent = revenue > 0 ? (grossProfit / revenue) * 100 : 0;
  return {
    newUsers: parseInt(row.new_users ?? '0', 10),
    revenue,
    cogs,
    grossProfit,
    grossMarginPercent,
    orderCount: parseInt(row.order_count ?? '0', 10),
    activeClients: parseInt(row.active_clients ?? '0', 10),
    revenuePerDayAvg: daysInPeriod > 0 ? revenue / daysInPeriod : 0,
    daysInPeriod,
  };
}

export async function getPreviousPeriodRange(from: string, to: string): Promise<PeriodRange> {
  const fromD = new Date(from);
  const toD = new Date(to);
  const days = Math.round((toD.getTime() - fromD.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  const prevToD = new Date(fromD);
  prevToD.setDate(prevToD.getDate() - 1);
  const prevFromD = new Date(prevToD);
  prevFromD.setDate(prevFromD.getDate() - days + 1);
  return {
    from: prevFromD.toISOString().slice(0, 10),
    to: prevToD.toISOString().slice(0, 10),
  };
}

export async function getTop10Clients(from?: string | null, to?: string | null): Promise<TopClient[]> {
  const periodFilter =
    from && to
      ? ` AND o.created_at::date >= $1::date AND o.created_at::date <= $2::date`
      : '';
  const params = from && to ? [from, to] : [];
  const r = await db.query<{ user_id: number; total_sum: string; telegram_username: string | null }>(
    `SELECT o.user_id, COALESCE(SUM(o.total), 0)::text AS total_sum, u.telegram_username
     FROM orders o
     JOIN users u ON u.id = o.user_id
     WHERE o.user_id IS NOT NULL AND o.created_at <= NOW() AND o.total >= 0 AND o.status IS NOT NULL${periodFilter}
     GROUP BY o.user_id, u.telegram_username
     ORDER BY SUM(o.total) DESC
     LIMIT 10`,
    params
  );
  return r.rows.map((row) => ({
    userId: row.user_id,
    totalSum: parseFloat(row.total_sum ?? '0') || 0,
    telegramUsername: row.telegram_username,
  }));
}

export async function getAvgOrderIntervalDays(from?: string | null, to?: string | null): Promise<number | null> {
  const periodFilter =
    from && to
      ? ` AND o.created_at::date >= $1::date AND o.created_at::date <= $2::date`
      : '';
  const subqFilter =
    from && to
      ? ` AND o2.created_at::date >= $1::date AND o2.created_at::date <= $2::date`
      : '';
  const params = from && to ? [from, to] : [];
  const r = await db.query<{ avg_days: string | null }>(
    `WITH first_second AS (
       SELECT o.user_id,
              MIN(o.created_at) AS first_at,
              (SELECT MIN(o2.created_at) FROM orders o2 WHERE o2.user_id = o.user_id AND o2.created_at > MIN(o.created_at)${subqFilter}) AS second_at
       FROM orders o
       WHERE o.user_id IS NOT NULL AND o.created_at <= NOW() AND o.total >= 0 AND o.status IS NOT NULL${periodFilter}
       GROUP BY o.user_id
       HAVING COUNT(*) >= 2
     )
     SELECT AVG(EXTRACT(EPOCH FROM (second_at - first_at)) / 86400)::text AS avg_days FROM first_second WHERE second_at IS NOT NULL`,
    params
  );
  const val = r.rows[0]?.avg_days;
  return val != null ? parseFloat(val) : null;
}

function retentionSql(days: number, from?: string | null, to?: string | null) {
  const periodFilter =
    from && to
      ? ` HAVING MIN(created_at)::date >= $1::date AND MIN(created_at)::date <= $2::date`
      : '';
  const params = from && to ? [from, to] : [];
  return {
    sql: `WITH first_order AS (
       SELECT user_id, MIN(created_at) AS first_at FROM orders WHERE user_id IS NOT NULL${PAID_ORDERS_FILTER} GROUP BY user_id${periodFilter}
     ),
     second_in_window AS (
       SELECT COUNT(DISTINCT o.user_id)::text AS cnt
       FROM orders o
       JOIN first_order f ON f.user_id = o.user_id AND o.created_at > f.first_at
          AND o.created_at <= f.first_at + INTERVAL '${days} days'
       WHERE o.user_id IS NOT NULL${PAID_ORDERS_FILTER}
     ),
     total AS (SELECT COUNT(*)::text AS cnt FROM first_order)
     SELECT (SELECT cnt FROM second_in_window) AS repeat_cnt, (SELECT cnt FROM total) AS total_with_first`,
    params,
  };
}

export async function getRetention7Days(from?: string | null, to?: string | null): Promise<number> {
  const { sql, params } = retentionSql(7, from, to);
  const r = await db.query<{ repeat_cnt: string; total_with_first: string }>(sql, params);
  const row = r.rows[0];
  const total = parseInt(row?.total_with_first ?? '0', 10);
  const repeat = parseInt(row?.repeat_cnt ?? '0', 10);
  return total > 0 ? (repeat / total) * 100 : 0;
}

export async function getRetention30Days(from?: string | null, to?: string | null): Promise<number> {
  const { sql, params } = retentionSql(30, from, to);
  const r = await db.query<{ repeat_cnt: string; total_with_first: string }>(sql, params);
  const row = r.rows[0];
  const total = parseInt(row?.total_with_first ?? '0', 10);
  const repeat = parseInt(row?.repeat_cnt ?? '0', 10);
  return total > 0 ? (repeat / total) * 100 : 0;
}

export async function getCohortAnalysis(from?: string | null, to?: string | null): Promise<CohortRow[]> {
  const periodFilter =
    from && to
      ? ` AND u.created_at::date >= $1::date AND u.created_at::date <= $2::date`
      : '';
  const orderPeriodFilter =
    from && to
      ? ` AND o.created_at::date >= $1::date AND o.created_at::date <= $2::date`
      : '';
  const params = from && to ? [from, to] : [];
  const r = await db.query<{ cohort_month: string; cohort_size: string; repeat_count: string }>(
    `WITH cohort_base AS (
       SELECT id, date_trunc('month', u.created_at)::date AS cohort_month FROM users u WHERE 1=1${periodFilter}
     ),
     cohort_sizes AS (
       SELECT cohort_month, COUNT(*) AS cohort_size FROM cohort_base GROUP BY cohort_month
     ),
     repeat_users AS (
       SELECT user_id FROM orders o WHERE user_id IS NOT NULL${VALID_ORDERS_FILTER}${orderPeriodFilter} GROUP BY user_id HAVING COUNT(*) >= 2
     ),
     repeat_agg AS (
       SELECT c.cohort_month, COUNT(*) AS repeat_count
       FROM cohort_base c JOIN repeat_users r ON r.user_id = c.id GROUP BY c.cohort_month
     )
     SELECT cs.cohort_month::text AS cohort_month, cs.cohort_size::text AS cohort_size,
            COALESCE(ra.repeat_count::text, '0') AS repeat_count
     FROM cohort_sizes cs
     LEFT JOIN repeat_agg ra ON ra.cohort_month = cs.cohort_month
     ORDER BY cs.cohort_month DESC
     LIMIT 24`,
    params
  );
  return r.rows.map((row) => {
    const size = parseInt(row.cohort_size, 10) || 0;
    const repeat = parseInt(row.repeat_count, 10) || 0;
    return {
      cohortMonth: row.cohort_month?.slice(0, 7) ?? '',
      cohortSize: size,
      repeatCount: repeat,
      repeatPercent: size > 0 ? (repeat / size) * 100 : 0,
    };
  });
}

export interface FunnelStep {
  label: string;
  count: number;
  percent: number;
}

export async function getFunnel(from?: string | null, to?: string | null): Promise<FunnelStep[]> {
  const periodFilter =
    from && to
      ? ` AND created_at::date >= $1::date AND created_at::date <= $2::date`
      : '';
  const usersFilter =
    from && to
      ? ` WHERE created_at::date >= $1::date AND created_at::date <= $2::date`
      : '';
  const params = from && to ? [from, to] : [];
  const r = await db.query<{
    users: string;
    placed_order: string;
    paid: string;
    repeat: string;
  }>(
    `SELECT
       (SELECT COUNT(*) FROM users ${usersFilter})::text AS users,
       (SELECT COUNT(DISTINCT user_id) FROM orders WHERE user_id IS NOT NULL${VALID_ORDERS_FILTER}${periodFilter})::text AS placed_order,
       (SELECT COUNT(DISTINCT user_id) FROM orders WHERE user_id IS NOT NULL${PAID_ORDERS_FILTER}${periodFilter})::text AS paid,
       (SELECT COUNT(*) FROM (SELECT user_id FROM orders WHERE user_id IS NOT NULL${PAID_ORDERS_FILTER}${periodFilter} GROUP BY user_id HAVING COUNT(*) >= 2) x)::text AS repeat`,
    params
  );
  const row = r.rows[0];
  const users = parseInt(row?.users ?? '0', 10);
  const placed = parseInt(row?.placed_order ?? '0', 10);
  const paid = parseInt(row?.paid ?? '0', 10);
  const repeat = parseInt(row?.repeat ?? '0', 10);
  const base = users || 1;
  return [
    { label: 'Пользователи', count: users, percent: 100 },
    { label: 'Оформили заказ', count: placed, percent: (placed / base) * 100 },
    { label: 'Оплатили', count: paid, percent: (paid / base) * 100 },
    { label: 'Повторный заказ', count: repeat, percent: (repeat / base) * 100 },
  ];
}

/** Repeat buyers %: users with ≥2 paid orders / users with ≥1 paid order (in period when from/to set). */
export async function getRepeatBuyersPercentPaid(from?: string | null, to?: string | null): Promise<number> {
  const periodFilter =
    from && to
      ? ` AND created_at::date >= $1::date AND created_at::date <= $2::date`
      : '';
  const params = from && to ? [from, to] : [];
  const r = await db.query<{ repeat_count: string; total_with_paid: string }>(
    `WITH order_counts AS (
       SELECT user_id, COUNT(*) AS cnt FROM orders WHERE user_id IS NOT NULL${PAID_ORDERS_FILTER}${periodFilter} GROUP BY user_id
     )
     SELECT
       (SELECT COUNT(*) FROM order_counts WHERE cnt > 1)::text AS repeat_count,
       (SELECT COUNT(*) FROM order_counts)::text AS total_with_paid`,
    params
  );
  const row = r.rows[0];
  const total = parseInt(row?.total_with_paid ?? '0', 10);
  const repeat = parseInt(row?.repeat_count ?? '0', 10);
  return total > 0 ? (repeat / total) * 100 : 0;
}

/** % of users (in period: registered in period) without any order in period. When no period: all users vs all with orders. */
export async function getClientsWithoutOrdersPercent(from?: string | null, to?: string | null): Promise<number> {
  const usersFilter =
    from && to
      ? ` WHERE created_at::date >= $1::date AND created_at::date <= $2::date`
      : '';
  const ordersFilter =
    from && to
      ? ` AND o.created_at::date >= $1::date AND o.created_at::date <= $2::date`
      : '';
  const params = from && to ? [from, to] : [];
  const withOrdersSubq =
    from && to
      ? `(SELECT COUNT(DISTINCT u.id) FROM users u WHERE u.created_at::date >= $1::date AND u.created_at::date <= $2::date AND EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.user_id IS NOT NULL${VALID_ORDERS_FILTER} AND o.created_at::date >= $1::date AND o.created_at::date <= $2::date))`
      : `(SELECT COUNT(DISTINCT user_id) FROM orders WHERE user_id IS NOT NULL${VALID_ORDERS_FILTER})`;
  const r = await db.query<{ users: string; with_orders: string }>(
    `SELECT (SELECT COUNT(*) FROM users ${usersFilter})::text AS users, ${withOrdersSubq}::text AS with_orders`,
    params
  );
  const row = r.rows[0];
  const users = parseInt(row?.users ?? '0', 10);
  const withOrders = parseInt(row?.with_orders ?? '0', 10);
  return users > 0 ? ((users - withOrders) / users) * 100 : 0;
}
