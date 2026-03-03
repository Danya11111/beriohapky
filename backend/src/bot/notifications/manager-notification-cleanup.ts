import { db } from '../../database/connection';
import { logger } from '../../utils/logger';
import { getBot } from '../bot';
import { config } from '../../config';

const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
const INTERVAL_MS = 15 * 60 * 1000; // каждые 15 минут

/**
 * Убирает кнопку «Отменить заказ» у сообщений старше 2 часов.
 * Вызывается по таймеру после старта бота.
 */
async function cleanupManagerNotificationButtons(): Promise<void> {
  const cutoff = new Date(Date.now() - TWO_HOURS_MS);
  const result = await db.query(
    `SELECT id, order_number, manager_notification_chat_id, manager_notification_message_id
     FROM orders
     WHERE manager_notification_message_id IS NOT NULL
       AND created_at < $1`,
    [cutoff]
  );
  if (result.rows.length === 0) return;

  const bot = getBot();
  for (const row of result.rows) {
    const chatId = row.manager_notification_chat_id;
    const messageId = row.manager_notification_message_id;
    if (chatId == null || messageId == null) continue;
    try {
      await bot.telegram.editMessageReplyMarkup(chatId, messageId, undefined, { inline_keyboard: [] });
    } catch (err) {
      logger.warn('Manager notification cleanup: failed to edit message', {
        orderId: row.id,
        orderNumber: row.order_number,
        chatId,
        messageId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    await db.query(
      `UPDATE orders SET manager_notification_chat_id = NULL, manager_notification_message_id = NULL WHERE id = $1`,
      [row.id]
    );
  }
  logger.debug('Manager notification cleanup', { cleared: result.rows.length });
}

let intervalId: ReturnType<typeof setInterval> | null = null;

export function startManagerNotificationCleanup(): void {
  if (intervalId) return;
  if (!config.orders.groupChatId && !config.managers.groupChatId) return;

  intervalId = setInterval(() => {
    cleanupManagerNotificationButtons().catch((err) => {
      logger.error('Manager notification cleanup error', { error: err instanceof Error ? err.message : String(err) });
    });
  }, INTERVAL_MS);
  // первый запуск через 1 мин после старта
  setTimeout(() => {
    cleanupManagerNotificationButtons().catch(() => {});
  }, 60_000);
  logger.info('Manager notification button cleanup started (every 15 min, hide after 2h)');
}
