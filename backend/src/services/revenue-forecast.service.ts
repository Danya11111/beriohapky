/**
 * CHANGE: Baseline revenue forecast (EWMA + linear trend) with confidence bands.
 * Uses valid orders only: created_at <= NOW(), total >= 0, status IS NOT NULL.
 */

import { db } from '../database/connection';

// CHANGE: anti-noise — same as admin analytics (created_at <= NOW(), total >= 0, status IS NOT NULL)

export interface ForecastPoint {
  date: string;
  value: number;
  lower: number;
  upper: number;
}

export interface RevenueForecastResult {
  historical: { date: string; value: number }[];
  forecast: ForecastPoint[];
  mape14d: number | null;
  /** Краткий прогноз: завтра, на неделю, на месяц (суммы). */
  summary?: { tomorrow: number; week: number; month: number };
  /** Подсказки по качеству данных и точности. */
  tips?: string[];
}

const PAID_ORDERS_WHERE = ` AND created_at <= NOW() AND total >= 0 AND status IS NOT NULL
  AND (payment_status IN ('confirmed', 'paid') OR status IN ('completed', 'delivered', 'shipped', 'in_delivery', 'ready'))`;

/** Fetch daily revenue for last N days (paid orders only — same filter as dashboard). Dates in Europe/Moscow; one SQL with generate_series + LEFT JOIN. */
export async function getDailyRevenueSeries(days: number): Promise<{ date: string; value: number }[]> {
  const r = await db.query<{ d: string; total: string }>(
    `WITH dr AS (
       SELECT (created_at AT TIME ZONE 'Europe/Moscow')::date AS d, COALESCE(SUM(total), 0)::numeric AS total
       FROM orders
       WHERE (created_at AT TIME ZONE 'Europe/Moscow')::date >= (CURRENT_DATE AT TIME ZONE 'Europe/Moscow')::date - $1::int
         AND (created_at AT TIME ZONE 'Europe/Moscow')::date <= (CURRENT_DATE AT TIME ZONE 'Europe/Moscow')::date${PAID_ORDERS_WHERE}
       GROUP BY (created_at AT TIME ZONE 'Europe/Moscow')::date
     ),
     range AS (
       SELECT ((CURRENT_DATE AT TIME ZONE 'Europe/Moscow')::date - ($1::int - 1) + g)::date AS d
       FROM generate_series(0, $1::int - 1) AS g
     )
     SELECT r.d::text AS d, COALESCE(dr.total, 0)::text AS total
     FROM range r
     LEFT JOIN dr ON dr.d = r.d
     ORDER BY r.d`,
    [days]
  );
  return r.rows.map((row) => ({
    date: row.d,
    value: parseFloat(row.total ?? '0') || 0,
  }));
}

/** Simple linear regression: y = a + b*x. Returns [a, b] and residual std. Works with n>=0. */
function linearRegression(
  points: { x: number; y: number }[]
): { a: number; b: number; std: number } {
  const n = points.length;
  if (n === 0) return { a: 0, b: 0, std: 5000 };
  if (n === 1) {
    const y = points[0].y;
    return { a: y, b: 0, std: Math.max(y * 0.5, 1000) };
  }
  let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0;
  for (const p of points) {
    sumX += p.x;
    sumY += p.y;
    sumXY += p.x * p.y;
    sumX2 += p.x * p.x;
  }
  const b = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX) || 0;
  const a = (sumY - b * sumX) / n;
  let sse = 0;
  for (const p of points) {
    const fit = a + b * p.x;
    sse += (p.y - fit) ** 2;
  }
  const std = n > 2 ? Math.sqrt(sse / (n - 2)) : 0;
  return { a, b, std };
}

/** MAPE over last 14 days (actual vs forecast from same model on prior data). */
function computeMape14(historical: { date: string; value: number }[]): number | null {
  if (historical.length < 15) return null;
  const last14 = historical.slice(-14);
  const prior = historical.slice(0, -14);
  const points = prior.map((p, i) => ({ x: i, y: p.value }));
  const { a, b } = linearRegression(points);
  let sumApe = 0;
  let count = 0;
  for (let i = 0; i < last14.length; i++) {
    const x = prior.length + i;
    const pred = a + b * x;
    const actual = last14[i].value;
    if (actual > 0) {
      sumApe += Math.abs((actual - pred) / actual);
      count++;
    }
  }
  if (count === 0) return null;
  return (sumApe / count) * 100;
}

/**
 * Build forecast: historical series + horizon days with value, lower, upper (2σ).
 * Works even with 0–1 днями данных: наивный прогноз + широкий интервал.
 * С ростом данных точность растёт.
 * horizon: 1 | 7 | 14 | 30.
 */
export async function getRevenueForecast(horizon: 1 | 7 | 14 | 30 = 7): Promise<RevenueForecastResult> {
  const lookback = Math.max(7, Math.min(90, horizon * 3));
  const historical = await getDailyRevenueSeries(lookback);
  const points = historical.map((p, i) => ({ x: i, y: p.value }));
  const { a, b, std } = linearRegression(points);
  const n = points.length;

  const nonZeroCount = points.filter((p) => p.y > 0).length;
  const lastValue = points.length > 0 ? points[points.length - 1].y : 0;
  const avgNonZero = nonZeroCount > 0
    ? points.filter((p) => p.y > 0).reduce((s, p) => s + p.y, 0) / nonZeroCount
    : 0;

  const tips: string[] = [];
  if (n < 7) {
    tips.push('Мало данных — прогноз приблизительный. Соберите ещё 7+ дней для стабильных оценок.');
  }
  if (n >= 7 && n < 30) {
    tips.push('Прогноз станет точнее после накопления 30+ дней выручки.');
  }
  if (n >= 30) {
    tips.push('Достаточно данных — прогноз использует линейный тренд.');
  }
  if (nonZeroCount < 3 && n > 0) {
    tips.push('Рекомендуем активнее привлекать заказы — появятся более надёжные тренды.');
  }

  const forecast: ForecastPoint[] = [];
  const maxH = Math.max(horizon, 30);
  for (let h = 1; h <= maxH; h++) {
    const x = n + h - 1;
    let value = Math.max(0, a + b * x);
    if (n === 0) value = 0;
    else if (n === 1) value = lastValue;
    else if (nonZeroCount > 0 && value === 0 && avgNonZero > 0)
      value = Math.max(1, Math.round(avgNonZero * 0.1) / 100);
    const band = 2 * std;
    const d = new Date();
    d.setDate(d.getDate() + h);
    forecast.push({
      date: d.toISOString().slice(0, 10),
      value: Math.round(value * 100) / 100,
      lower: Math.max(0, Math.round((value - band) * 100) / 100),
      upper: Math.round((value + band) * 100) / 100,
    });
  }

  const slice = forecast.slice(0, horizon);
  const tomorrow = forecast[0];
  const weekSum = forecast.slice(0, 7).reduce((s, p) => s + p.value, 0);
  const monthSum = forecast.slice(0, 30).reduce((s, p) => s + p.value, 0);

  const mape14d = computeMape14(historical);
  return {
    historical,
    forecast: slice,
    mape14d: mape14d != null ? Math.round(mape14d * 10) / 10 : null,
    summary: {
      tomorrow: tomorrow?.value ?? 0,
      week: Math.round(weekSum * 100) / 100,
      month: Math.round(monthSum * 100) / 100,
    },
    tips: tips.length > 0 ? tips : undefined,
  };
}

/**
 * Yesterday's actual revenue (valid orders only).
 */
export async function getYesterdayRevenue(): Promise<number> {
  const row = await db.query<{ total: string }>(
    `SELECT COALESCE(SUM(total), 0)::text AS total
     FROM orders
     WHERE (created_at AT TIME ZONE 'Europe/Moscow')::date = (CURRENT_DATE AT TIME ZONE 'Europe/Moscow')::date - 1
       AND created_at <= NOW() AND total >= 0 AND status IS NOT NULL`
  );
  return parseFloat(row.rows[0]?.total ?? '0') || 0;
}

/** Revenue for a specific date (Europe/Moscow). Used for WoW/MoM. */
export async function getRevenueForDate(dateYmd: string): Promise<number> {
  const row = await db.query<{ total: string }>(
    `SELECT COALESCE(SUM(total), 0)::text AS total
     FROM orders
     WHERE (created_at AT TIME ZONE 'Europe/Moscow')::date = $1::date
       AND created_at <= NOW() AND total >= 0 AND status IS NOT NULL`,
    [dateYmd]
  );
  return parseFloat(row.rows[0]?.total ?? '0') || 0;
}

/**
 * Prediction for yesterday: model trained on days before yesterday; returns { value, std }.
 * CHANGE: for cron alert — actual < value - 2*std triggers alert.
 */
export async function getYesterdayForecast(): Promise<{ value: number; std: number }> {
  const series = await getDailyRevenueSeries(60);
  if (series.length < 2) return { value: 0, std: 0 };
  const prior = series.slice(0, -1);
  const points = prior.map((p, i) => ({ x: i, y: p.value }));
  const { a, b, std } = linearRegression(points);
  const xNext = prior.length;
  const value = Math.max(0, a + b * xNext);
  return { value, std };
}
