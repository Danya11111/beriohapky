/**
 * CHANGE: Daily report for admins (owner/manager) — yesterday revenue, Δ vs forecast, new users, orders, top sources/clients.
 * Cron at ADMIN_DAILY_REPORT_AT (e.g. 09:00 Moscow). Text only; logs without PII.
 */

import cron from 'node-cron';
import { getBot } from '../bot';
import { config } from '../../config';
import { logger } from '../../utils/logger';
import { getDailyReportData } from '../../services/admin-daily-report.service';

function getYesterdayYmd(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Parse ADMIN_DAILY_REPORT_AT (e.g. "09:00") as Moscow time; return cron minute and hour in UTC. Moscow = UTC+3. */
function getReportCronUtc(): { hour: number; minute: number } {
  const raw = config.admin.dailyReportAt || '09:00';
  const [h, m] = raw.trim().split(':').map((x) => parseInt(x, 10) || 0);
  const hourMoscow = Math.max(0, Math.min(23, h));
  const minute = Math.max(0, Math.min(59, m));
  const hourUtc = (hourMoscow - 3 + 24) % 24;
  return { hour: hourUtc, minute };
}

// CHANGE: in-memory cache for report aggregates (TTL 1 day)
const reportCache = new Map<string, { at: number; data: Awaited<ReturnType<typeof getDailyReportData>> }>();
const REPORT_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

async function runDailyReport(): Promise<void> {
  const chatId = config.admin.alertChatId ?? config.orders?.groupChatId ?? (config.managers?.groupChatId ? Number(config.managers.groupChatId) : null);
  if (!chatId || !Number.isFinite(chatId)) {
    logger.debug('Admin daily report: no chat configured');
    return;
  }

  const yesterdayYmd = getYesterdayYmd();
  const cached = reportCache.get(yesterdayYmd);
  const now = Date.now();
  let data: Awaited<ReturnType<typeof getDailyReportData>>;
  if (cached && now - cached.at < REPORT_CACHE_TTL_MS) {
    data = cached.data;
  } else {
    data = await getDailyReportData(yesterdayYmd);
    reportCache.set(yesterdayYmd, { at: now, data });
  }

  const { metrics, actual, forecast, topSourcesRows, topClients } = data;
  const newUsers = metrics?.newUsers ?? 0;
  const orderCount = metrics?.orderCount ?? 0;
  const avgCheck = orderCount > 0 ? (metrics?.revenue ?? 0) / orderCount : 0;
  const deltaForecast = actual - forecast.value;
  const deltaStr = forecast.value > 0
    ? (deltaForecast >= 0 ? `+${deltaForecast.toFixed(0)}` : deltaForecast.toFixed(0)) + ' ₽ к прогнозу'
    : '—';
  const topSourcesStr = topSourcesRows.rows
    .map((r) => `${r.source || 'unknown'}: ${r.count}`)
    .join(', ') || '—';
  const topClientsStr = topClients
    .map((c) => (c.telegramUsername ? `@${c.telegramUsername}` : `#${c.userId}`))
    .join(', ') || '—';

  const lines = [
    `📊 Ежедневный отчёт (${yesterdayYmd})`,
    '',
    `Выручка: ${actual.toFixed(0)} ₽ (${deltaStr})`,
    `Новых пользователей: ${newUsers}`,
    `Заказов: ${orderCount}`,
    `Средний чек: ${avgCheck.toFixed(0)} ₽`,
    '',
    `Топ источники: ${topSourcesStr}`,
    `Топ клиенты (всего): ${topClientsStr}`,
  ];
  const message = lines.join('\n');

  try {
    const bot = getBot();
    await bot.telegram.sendMessage(chatId, message);
    logger.info('Admin daily report sent', { chatId, date: yesterdayYmd });
  } catch (err) {
    logger.error('Admin daily report: send failed', {
      chatId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

export function startAdminDailyReportCron(): void {
  const { hour, minute } = getReportCronUtc();
  const expr = `${minute} ${hour} * * *`;
  if (!cron.validate(expr)) {
    logger.warn('Admin daily report: invalid cron', { expr });
    return;
  }
  cron.schedule(expr, () => {
    runDailyReport().catch((e) => logger.error('Admin daily report error', e));
  });
  logger.info('Admin daily report scheduled', { hourUtc: hour, minuteUtc: minute });
}
