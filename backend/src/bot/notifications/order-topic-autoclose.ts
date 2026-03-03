import { db } from '../../database/connection';
import { config } from '../../config';
import { logger } from '../../utils/logger';
import { getBot } from '../bot';

const ORDER_TOPIC_INACTIVITY_HOURS = 2;
const ORDER_TOPIC_AUTOCLOSE_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

let started = false;

async function closeInactiveOrderTopicsOnce(): Promise<void> {
  const groupChatId = config.orders.groupChatId ?? Number(config.managers.groupChatId);
  if (!Number.isFinite(groupChatId)) return;

  const result = await db.query<{ id: number; group_chat_id: number; message_thread_id: number; topic_name: string }>(
    `SELECT id, group_chat_id, message_thread_id, topic_name
     FROM manager_order_topics
     WHERE COALESCE(last_activity_at, created_at) < NOW() - INTERVAL '${ORDER_TOPIC_INACTIVITY_HOURS} hours'
     LIMIT 50`
  );

  const rows = result.rows || [];
  if (!rows.length) return;

  const bot = getBot();

  for (const row of rows) {
    try {
      await (bot.telegram as any).callApi('closeForumTopic', {
        chat_id: Number(row.group_chat_id),
        message_thread_id: Number(row.message_thread_id),
      });
      await db.query(`DELETE FROM manager_order_topics WHERE id = $1`, [row.id]);
      logger.info('Order topic auto-closed (2h inactive)', {
        topicId: row.id,
        groupChatId: row.group_chat_id,
        threadId: row.message_thread_id,
        topicName: row.topic_name,
      });
    } catch (err) {
      logger.warn('Order topic auto-close: failed', {
        topicId: row.id,
        threadId: row.message_thread_id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
}

export function startOrderTopicAutoCloseScheduler(): void {
  if (started) return;
  started = true;

  logger.info('Order topic auto-close scheduler started', {
    inactivityHours: ORDER_TOPIC_INACTIVITY_HOURS,
    intervalMs: ORDER_TOPIC_AUTOCLOSE_INTERVAL_MS,
  });

  void closeInactiveOrderTopicsOnce();
  setInterval(() => {
    void closeInactiveOrderTopicsOnce();
  }, ORDER_TOPIC_AUTOCLOSE_INTERVAL_MS);
}
