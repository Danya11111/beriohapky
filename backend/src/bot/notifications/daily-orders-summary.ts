import cron from 'node-cron';
import { getBot } from '../bot';
import { config } from '../../config';
import { logger } from '../../utils/logger';
import { db } from '../../database/connection';

/** ID топика "General" в группах с форумами. */
const GENERAL_TOPIC_THREAD_ID = 1;

async function runDailySummary(): Promise<void> {
  const chatId = config.orders.groupChatId ?? (config.managers.groupChatId ? Number(config.managers.groupChatId) : null);
  if (!chatId || !Number.isFinite(chatId)) {
    logger.debug('Daily orders summary: no group chat configured');
    return;
  }

  const result = await db.query<{ cnt: string; day: string }>(
    `SELECT
       COUNT(*)::text AS cnt,
       to_char((NOW() AT TIME ZONE 'Europe/Moscow')::date - interval '1 day', 'DD.MM.YYYY') AS day
     FROM orders
     WHERE (created_at AT TIME ZONE 'Europe/Moscow')::date = (NOW() AT TIME ZONE 'Europe/Moscow')::date - interval '1 day'`
  );
  const row = result.rows[0];
  const count = parseInt(row?.cnt ?? '0', 10);
  const dateStr = row?.day ?? '';

  const message = `📊 За ${dateStr} оформлено заказов: ${count}`;
  try {
    const bot = getBot();
    await bot.telegram.sendMessage(chatId, message, {
      message_thread_id: GENERAL_TOPIC_THREAD_ID,
    });
    logger.info('Daily orders summary sent', { chatId, count, dateStr });
  } catch (err) {
    logger.error('Daily orders summary: send failed', { chatId, error: err instanceof Error ? err.message : String(err) });
  }
}

/**
 * Запускает крон: в 00:00 по Москве отправляет в общую тему группы заказов
 * сообщение "За DD.MM.YYYY оформлено заказов: N".
 * 00:00 Москва = 21:00 UTC (предыдущего дня).
 */
export function startDailyOrdersSummary(): void {
  const cronExpression = '0 21 * * *';
  if (!cron.validate(cronExpression)) {
    logger.warn('Daily orders summary: invalid cron');
    return;
  }
  logger.info('Daily orders summary scheduled (00:00 Moscow)');
  cron.schedule(cronExpression, () => {
    runDailySummary().catch((e) => logger.error('Daily orders summary error', e));
  });
}
