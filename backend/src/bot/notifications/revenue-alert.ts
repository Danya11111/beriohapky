/**
 * CHANGE: Daily revenue alert — if actual < forecast−2σ or WoW/MoM drop > threshold, send to admin chat.
 * Uses valid orders only (created_at <= NOW(), total >= 0, status IS NOT NULL).
 */

import cron from 'node-cron';
import { getBot } from '../bot';
import { config } from '../../config';
import { logger } from '../../utils/logger';
import {
  getYesterdayRevenue,
  getYesterdayForecast,
  getRevenueForDate,
} from '../../services/revenue-forecast.service';

function getYesterdayYmd(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

async function runRevenueAlert(): Promise<void> {
  const chatId = config.admin.alertChatId ?? config.orders?.groupChatId ?? (config.managers?.groupChatId ? Number(config.managers.groupChatId) : null);
  if (!chatId || !Number.isFinite(chatId)) {
    logger.debug('Revenue alert: no admin/orders chat configured');
    return;
  }

  const [actual, forecast, rev7dAgo, rev30dAgo] = await Promise.all([
    getYesterdayRevenue(),
    getYesterdayForecast(),
    (() => {
      const d = new Date();
      d.setDate(d.getDate() - 7);
      return getRevenueForDate(d.toISOString().slice(0, 10));
    })(),
    (() => {
      const d = new Date();
      d.setDate(d.getDate() - 30);
      return getRevenueForDate(d.toISOString().slice(0, 10));
    })(),
  ]);

  const yesterdayYmd = getYesterdayYmd();
  const alerts: string[] = [];

  if (forecast.std >= 0 && actual < forecast.value - 2 * forecast.std && forecast.value > 0) {
    const pct = Math.round(((forecast.value - actual) / forecast.value) * 100);
    alerts.push(`📉 Выручка вчера (${yesterdayYmd}) ниже прогноза −2σ: ${actual.toFixed(0)} ₽ (прогноз ${forecast.value.toFixed(0)} ₽, −${pct}%)`);
  }

  const wowDropPercent = config.admin.alertWowDropPercent ?? 20;
  if (rev7dAgo > 0) {
    const wowPct = ((rev7dAgo - actual) / rev7dAgo) * 100;
    if (wowPct >= wowDropPercent) {
      alerts.push(`📉 WoW падение ${wowPct.toFixed(0)}% (порог ${wowDropPercent}%): вчера ${actual.toFixed(0)} ₽ vs 7 дн. назад ${rev7dAgo.toFixed(0)} ₽`);
    }
  }

  const momDropPercent = config.admin.alertMomDropPercent ?? 25;
  if (rev30dAgo > 0) {
    const momPct = ((rev30dAgo - actual) / rev30dAgo) * 100;
    if (momPct >= momDropPercent) {
      alerts.push(`📉 MoM падение ${momPct.toFixed(0)}% (порог ${momDropPercent}%): вчера ${actual.toFixed(0)} ₽ vs 30 дн. назад ${rev30dAgo.toFixed(0)} ₽`);
    }
  }

  if (alerts.length === 0) return;

  const message = `🔔 Алерт выручки (${yesterdayYmd})\n\n` + alerts.join('\n\n');
  try {
    const bot = getBot();
    await bot.telegram.sendMessage(chatId, message);
    logger.info('Revenue alert sent', { chatId, alertCount: alerts.length });
  } catch (err) {
    logger.error('Revenue alert: send failed', {
      chatId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/** Schedule: once per day at 07:00 Moscow (04:00 UTC). */
export function startRevenueAlertCron(): void {
  const expr = '0 4 * * *';
  if (!cron.validate(expr)) return;
  cron.schedule(expr, () => {
    runRevenueAlert().catch((e) => logger.error('Revenue alert error', e));
  });
  logger.info('Revenue alert cron scheduled (07:00 Moscow)');
}
