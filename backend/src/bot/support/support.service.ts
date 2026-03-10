import type { Context } from 'telegraf';
import type { Telegram } from 'telegraf';
import { db } from '../../database/connection';
import { cache } from '../../database/redis';
import { config } from '../../config';
import { logger } from '../../utils/logger';
import { formatClientTopicName } from '../../utils/client-topic-name';

export type SupportTicketStatus = 'open' | 'closed';

export interface SupportTicket {
  id: number;
  telegramId: number;
  telegramUsername: string | null;
  customerName: string | null;
  topicName: string | null;
  groupChatId: number;
  threadId: number;
  status: SupportTicketStatus;
  assignedManagerTelegramId: number | null;
  assignedManagerUsername: string | null;
  firstClientMessageAt: string | null;
  lastClientMessageAt: string | null;
  firstManagerResponseAt: string | null;
  lastManagerResponseAt: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

const SUPPORT_SESSION_TTL_SECONDS = 24 * 60 * 60; // 24h
const SUPPORT_PENDING_TTL_SECONDS = 15 * 60; // 15m

export function getSupportGroupChatId(): number | null {
  return config.support.groupChatId ?? null;
}

function getCandidateSupportGroupChatIds(): number[] {
  const raw = [config.orders.groupChatId, config.support.groupChatId, Number(config.managers.groupChatId)];
  const ids = raw.filter((value): value is number => Number.isFinite(value));
  return [...new Set(ids)];
}

/** Единая группа для тем клиентов (заказы + поддержка). */
function getClientTopicsGroupChatId(): number | null {
  const id = config.orders.groupChatId ?? config.support.groupChatId ?? Number(config.managers.groupChatId);
  return Number.isFinite(id) ? Number(id) : null;
}

/**
 * Единая группа для тем клиентов: заказы и поддержка — одна тема на клиента.
 */
export async function resolveSupportGroupChatIdForTelegramId(telegramId: number): Promise<number | null> {
  const openTicket = await getOpenTicketByTelegramId(telegramId);
  if (openTicket?.groupChatId) {
    return openTicket.groupChatId;
  }

  const latestTicket = await getLatestTicketByTelegramId(telegramId);
  if (latestTicket?.groupChatId) {
    return latestTicket.groupChatId;
  }

  for (const groupChatId of getCandidateSupportGroupChatIds()) {
    const orderTopic = await getOrderTopicByTelegramId(telegramId, groupChatId);
    if (orderTopic?.group_chat_id) {
      return Number(orderTopic.group_chat_id);
    }
  }

  return getClientTopicsGroupChatId();
}

function supportSessionKey(telegramId: number): string {
  return `support:active:${telegramId}`;
}

export async function setSupportSessionActive(telegramId: number, ticketId: number): Promise<void> {
  await cache.set(supportSessionKey(telegramId), { ticketId }, SUPPORT_SESSION_TTL_SECONDS);
}

export async function clearSupportSession(telegramId: number): Promise<void> {
  await cache.delete(supportSessionKey(telegramId));
}

export async function getSupportSession(telegramId: number): Promise<{ ticketId: number } | null> {
  return cache.get<{ ticketId: number }>(supportSessionKey(telegramId));
}

function supportPendingKey(telegramId: number): string {
  return `support:pending:${telegramId}`;
}

export async function setSupportPending(telegramId: number): Promise<void> {
  await cache.set(
    supportPendingKey(telegramId),
    { requestedAt: new Date().toISOString() },
    SUPPORT_PENDING_TTL_SECONDS
  );
}

export async function clearSupportPending(telegramId: number): Promise<void> {
  await cache.delete(supportPendingKey(telegramId));
}

export async function getSupportPending(telegramId: number): Promise<{ requestedAt: string } | null> {
  return cache.get<{ requestedAt: string }>(supportPendingKey(telegramId));
}

export async function getOpenTicketByTelegramId(telegramId: number): Promise<SupportTicket | null> {
  const result = await db.query(
    `SELECT id,
            telegram_id,
            telegram_username,
            customer_name,
            topic_name,
            group_chat_id,
            thread_id,
            status,
            assigned_manager_telegram_id,
            assigned_manager_username,
            first_client_message_at,
            last_client_message_at,
            first_manager_response_at,
            last_manager_response_at,
            created_at,
            updated_at,
            closed_at
     FROM support_tickets
     WHERE telegram_id = $1 AND status = 'open'
     ORDER BY id DESC
     LIMIT 1`,
    [telegramId]
  );

  if (!result.rows.length) return null;
  return mapRowToTicket(result.rows[0]);
}

export async function getTicketByThreadId(groupChatId: number, threadId: number): Promise<SupportTicket | null> {
  const result = await db.query(
    `SELECT id,
            telegram_id,
            telegram_username,
            customer_name,
            topic_name,
            group_chat_id,
            thread_id,
            status,
            assigned_manager_telegram_id,
            assigned_manager_username,
            first_client_message_at,
            last_client_message_at,
            first_manager_response_at,
            last_manager_response_at,
            created_at,
            updated_at,
            closed_at
     FROM support_tickets
     WHERE group_chat_id = $1 AND thread_id = $2
     ORDER BY id DESC
     LIMIT 1`,
    [groupChatId, threadId]
  );

  if (!result.rows.length) return null;
  return mapRowToTicket(result.rows[0]);
}

export async function getLatestTicketByTelegramId(telegramId: number): Promise<SupportTicket | null> {
  const result = await db.query(
    `SELECT id,
            telegram_id,
            telegram_username,
            customer_name,
            topic_name,
            group_chat_id,
            thread_id,
            status,
            assigned_manager_telegram_id,
            assigned_manager_username,
            first_client_message_at,
            last_client_message_at,
            first_manager_response_at,
            last_manager_response_at,
            created_at,
            updated_at,
            closed_at
     FROM support_tickets
     WHERE telegram_id = $1
     ORDER BY updated_at DESC, id DESC
     LIMIT 1`,
    [telegramId]
  );

  if (!result.rows.length) return null;
  return mapRowToTicket(result.rows[0]);
}

/**
 * Возвращает первый (старейший) тикет пользователя в данной группе — одна тема на пользователя, переиспользуется.
 */
export async function getFirstTicketByTelegramIdInGroup(
  telegramId: number,
  groupChatId: number
): Promise<SupportTicket | null> {
  const result = await db.query(
    `SELECT id,
            telegram_id,
            telegram_username,
            customer_name,
            topic_name,
            group_chat_id,
            thread_id,
            status,
            assigned_manager_telegram_id,
            assigned_manager_username,
            first_client_message_at,
            last_client_message_at,
            first_manager_response_at,
            last_manager_response_at,
            created_at,
            updated_at,
            closed_at
     FROM support_tickets
     WHERE telegram_id = $1 AND group_chat_id = $2
     ORDER BY id ASC
     LIMIT 1`,
    [telegramId, groupChatId]
  );

  if (!result.rows.length) return null;
  return mapRowToTicket(result.rows[0]);
}

function mapRowToTicket(row: Record<string, unknown>): SupportTicket {
  return {
    id: Number(row.id),
    telegramId: Number(row.telegram_id),
    telegramUsername: (row.telegram_username as string) || null,
    customerName: (row.customer_name as string) || null,
    topicName: (row.topic_name as string) || null,
    groupChatId: Number(row.group_chat_id),
    threadId: Number(row.thread_id),
    status: row.status as SupportTicketStatus,
    assignedManagerTelegramId: row.assigned_manager_telegram_id ? Number(row.assigned_manager_telegram_id) : null,
    assignedManagerUsername: (row.assigned_manager_username as string) || null,
    firstClientMessageAt: row.first_client_message_at ? String(row.first_client_message_at) : null,
    lastClientMessageAt: row.last_client_message_at ? String(row.last_client_message_at) : null,
    firstManagerResponseAt: row.first_manager_response_at ? String(row.first_manager_response_at) : null,
    lastManagerResponseAt: row.last_manager_response_at ? String(row.last_manager_response_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    closedAt: row.closed_at ? String(row.closed_at) : null,
  };
}

function formatUserLabel(user: { id: number; username?: string; first_name?: string; last_name?: string }): string {
  const username = user.username ? `@${user.username}` : null;
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || null;
  return username || name || `id:${user.id}`;
}

function formatSupportDateTime(date: Date): string {
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      timeZone: config.support.timeZone || 'Europe/Moscow',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

type TelegramUserShape = {
  id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
};

type PersistentSupportTicketResult = {
  ticket: SupportTicket;
  announcementKind: 'new' | 'resumed' | null;
};

type ManagerOrderTopicRow = {
  group_chat_id: number;
  telegram_id: number | null;
  topic_name: string | null;
  message_thread_id: number;
};

async function getOrderTopicByTelegramId(
  telegramId: number,
  groupChatId: number
): Promise<ManagerOrderTopicRow | null> {
  const result = await db.query<ManagerOrderTopicRow>(
    `SELECT group_chat_id, telegram_id, topic_name, message_thread_id
     FROM manager_order_topics
     WHERE group_chat_id = $1 AND telegram_id = $2
     LIMIT 1`,
    [groupChatId, telegramId]
  );
  return result.rows[0] || null;
}

async function getOrderTopicByThreadId(
  groupChatId: number,
  threadId: number
): Promise<ManagerOrderTopicRow | null> {
  const result = await db.query<ManagerOrderTopicRow>(
    `SELECT group_chat_id, telegram_id, topic_name, message_thread_id
     FROM manager_order_topics
     WHERE group_chat_id = $1 AND message_thread_id = $2
     LIMIT 1`,
    [groupChatId, threadId]
  );
  return result.rows[0] || null;
}

async function syncOrderTopicBinding(
  groupChatId: number,
  telegramId: number,
  threadId: number,
  topicName: string
): Promise<void> {
  const phonePlaceholder = `support-topic:${telegramId}`;

  try {
    await db.query(
      `INSERT INTO manager_order_topics (
         group_chat_id,
         telegram_id,
         client_phone_normalized,
         topic_name,
         message_thread_id
       )
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (group_chat_id, telegram_id) WHERE telegram_id IS NOT NULL DO UPDATE SET
         client_phone_normalized = COALESCE(manager_order_topics.client_phone_normalized, EXCLUDED.client_phone_normalized),
         topic_name = EXCLUDED.topic_name,
         message_thread_id = EXCLUDED.message_thread_id,
         last_activity_at = NOW()`,
      [groupChatId, telegramId, phonePlaceholder, topicName, threadId]
    );
  } catch (error: any) {
    if (error?.code === '42703') {
      await db.query(
        `INSERT INTO manager_order_topics (
           group_chat_id,
           telegram_id,
           client_phone_normalized,
           topic_name,
           message_thread_id
         )
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (group_chat_id, telegram_id) WHERE telegram_id IS NOT NULL DO UPDATE SET
           client_phone_normalized = COALESCE(manager_order_topics.client_phone_normalized, EXCLUDED.client_phone_normalized),
           topic_name = EXCLUDED.topic_name,
           message_thread_id = EXCLUDED.message_thread_id`,
        [groupChatId, telegramId, phonePlaceholder, topicName, threadId]
      );
      return;
    }
    throw error;
  }
}

async function createForumTopic(
  telegram: Telegram,
  groupChatId: number,
  topicName: string
): Promise<{ threadId: number }> {
  const result = (await (telegram as any).callApi('createForumTopic', {
    chat_id: groupChatId,
    name: topicName,
  })) as { message_thread_id: number };

  return { threadId: Number(result.message_thread_id) };
}

async function reopenForumTopicSafe(telegram: Telegram, groupChatId: number, threadId: number): Promise<void> {
  try {
    await (telegram as any).callApi('reopenForumTopic', {
      chat_id: groupChatId,
      message_thread_id: threadId,
    });
  } catch {
    // ignore
  }
}

async function sendToTopic(telegram: Telegram, groupChatId: number, threadId: number, text: string): Promise<void> {
  await (telegram as any).callApi('sendMessage', {
    chat_id: groupChatId,
    message_thread_id: threadId,
    text,
  });
}

async function ensurePersistentSupportTicket(
  telegram: Telegram,
  user: TelegramUserShape,
  groupChatId: number,
  customerName: string | null,
  fallbackTopicName: string
): Promise<PersistentSupportTicketResult> {
  const orderTopic = await getOrderTopicByTelegramId(user.id, groupChatId);
  const supportTopic = await getFirstTicketByTelegramIdInGroup(user.id, groupChatId);

  const binding = orderTopic
    ? {
        threadId: Number(orderTopic.message_thread_id),
        topicName: orderTopic.topic_name || fallbackTopicName,
      }
    : supportTopic
      ? {
          threadId: supportTopic.threadId,
          topicName: supportTopic.topicName || fallbackTopicName,
        }
      : null;

  let threadId = binding?.threadId ?? null;
  let topicName = binding?.topicName ?? fallbackTopicName;
  let announcementKind: 'new' | 'resumed' | null = null;

  if (!threadId) {
    const created = await createForumTopic(telegram, groupChatId, topicName);
    threadId = created.threadId;
    announcementKind = 'new';
  }

  await db.query(
    `UPDATE support_tickets
     SET status = 'closed',
         closed_at = COALESCE(closed_at, NOW()),
         updated_at = NOW()
     WHERE telegram_id = $1
       AND status = 'open'
       AND NOT (group_chat_id = $2 AND thread_id = $3)`,
    [user.id, groupChatId, threadId]
  );

  const existingForThread = await db.query<{ id: number; status: SupportTicketStatus }>(
    `SELECT id, status
     FROM support_tickets
     WHERE telegram_id = $1
       AND group_chat_id = $2
       AND thread_id = $3
     ORDER BY id ASC
     LIMIT 1`,
    [user.id, groupChatId, threadId]
  );

  let ticketId: number;

  if (existingForThread.rows[0]) {
    const existing = existingForThread.rows[0];
    ticketId = Number(existing.id);
    if (existing.status !== 'open') {
      announcementKind = announcementKind || 'resumed';
    }
    await db.query(
      `UPDATE support_tickets
       SET telegram_username = COALESCE($2, telegram_username),
           customer_name = COALESCE($3, customer_name),
           topic_name = COALESCE($4, topic_name),
           status = 'open',
           closed_at = NULL,
           updated_at = NOW(),
           assigned_manager_telegram_id = CASE WHEN status = 'closed' THEN NULL ELSE assigned_manager_telegram_id END,
           assigned_manager_username = CASE WHEN status = 'closed' THEN NULL ELSE assigned_manager_username END,
           first_client_message_at = CASE WHEN status = 'closed' THEN NULL ELSE first_client_message_at END,
           last_client_message_at = CASE WHEN status = 'closed' THEN NULL ELSE last_client_message_at END,
           first_manager_response_at = CASE WHEN status = 'closed' THEN NULL ELSE first_manager_response_at END,
           last_manager_response_at = CASE WHEN status = 'closed' THEN NULL ELSE last_manager_response_at END
       WHERE id = $1`,
      [ticketId, user.username || null, customerName, topicName]
    );
  } else {
    const insert = await db.query<{ id: number }>(
      `INSERT INTO support_tickets (
         telegram_id,
         telegram_username,
         customer_name,
         topic_name,
         group_chat_id,
         thread_id,
         status,
         created_at,
         updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, 'open', NOW(), NOW())
       RETURNING id`,
      [user.id, user.username || null, customerName, topicName, groupChatId, threadId]
    );
    ticketId = Number(insert.rows[0].id);
    announcementKind = announcementKind || 'resumed';
  }

  await reopenForumTopicSafe(telegram, groupChatId, threadId);
  await syncOrderTopicBinding(groupChatId, user.id, threadId, topicName);
  await setSupportSessionActive(user.id, ticketId);

  const ticket = await getTicketByThreadId(groupChatId, threadId);
  if (!ticket) {
    throw new Error(`Failed to resolve support ticket for telegram_id=${user.id}, thread_id=${threadId}`);
  }

  return { ticket, announcementKind };
}

export async function sendToSupportLog(
  ctx: Context,
  text: string,
  extra?: { disable_notification?: boolean; reply_markup?: unknown }
): Promise<void> {
  const chatId = config.support.groupChatId;
  if (!chatId) {
    return;
  }
  const threadId = config.support.logThreadId;
  try {
    await (ctx.telegram as any).callApi('sendMessage', {
      chat_id: chatId,
      ...(threadId ? { message_thread_id: threadId } : {}),
      text,
      ...(extra || {}),
    });
  } catch (error) {
    logger.warn('Failed to write support log message', {
      chatId,
      threadId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function startSupport(ctx: Context): Promise<SupportTicket> {
  const user = ctx.from;
  if (!user) {
    throw new Error('Missing Telegram user');
  }

  const groupChatId = await resolveSupportGroupChatIdForTelegramId(user.id);
  if (!groupChatId) {
    throw new Error('Support group chat id is not configured');
  }

  const groupChatIdNum = Number(groupChatId);

  // Ensure group is a forum supergroup
  const chatInfo = await ctx.telegram.getChat(groupChatId);
  const isForum = Boolean((chatInfo as any)?.is_forum);
  if (!isForum) {
    logger.error('Support group is not a forum (topics disabled)', {
      groupChatId,
      chatType: (chatInfo as any)?.type,
      isForum: (chatInfo as any)?.is_forum,
    });
    throw new Error(
      'Support group must be a supergroup with Topics enabled (forum). Enable Topics in Telegram group settings.'
    );
  }

  const customerName = [user.first_name, (user as any).last_name].filter(Boolean).join(' ').trim() || null;
  const topicName = formatClientTopicName(customerName, user.username || null, user.id);
  const userLabel = formatUserLabel({
    id: user.id,
    username: user.username,
    first_name: user.first_name,
    last_name: (user as any).last_name,
  });
  const ensured = await ensurePersistentSupportTicket(
    ctx.telegram,
    {
      id: user.id,
      username: user.username,
      first_name: user.first_name,
      last_name: (user as any).last_name,
    },
    groupChatIdNum,
    customerName,
    topicName
  );

  if (ensured.announcementKind) {
    const intro =
      ensured.announcementKind === 'new'
        ? 'Новый чат поддержки.'
        : 'Клиент снова открыл чат поддержки.';
    await sendToTopic(
      ctx.telegram,
      groupChatId,
      ensured.ticket.threadId,
      `${intro}\nКлиент: ${userLabel} (id: ${user.id})\nНапишите ответ в этой теме — бот доставит ответ клиенту.\n\n` +
        `⏱ ${formatSupportDateTime(new Date())}`
    );
  }

  return ensured.ticket;
}

export async function markTicketClientMessage(
  ticketId: number,
  at: Date
): Promise<{
  isFirstClientMessage: boolean;
  firstClientMessageAt: string | null;
  lastClientMessageAt: string | null;
  firstManagerResponseAt: string | null;
}> {
  const result = await db.query(
    `WITH prev AS (
        SELECT first_client_message_at
        FROM support_tickets
        WHERE id = $2
      ),
      upd AS (
        UPDATE support_tickets
        SET first_client_message_at = COALESCE(first_client_message_at, $1),
            last_client_message_at = $1,
            updated_at = NOW()
        WHERE id = $2
        RETURNING first_client_message_at, last_client_message_at, first_manager_response_at
      )
      SELECT upd.first_client_message_at,
             upd.last_client_message_at,
             upd.first_manager_response_at,
             (prev.first_client_message_at IS NULL) AS is_first_client_message
      FROM upd, prev`,
    [at, ticketId]
  );

  const row = result.rows[0] || {};
  return {
    isFirstClientMessage: Boolean(row.is_first_client_message),
    firstClientMessageAt: row.first_client_message_at ? String(row.first_client_message_at) : null,
    lastClientMessageAt: row.last_client_message_at ? String(row.last_client_message_at) : null,
    firstManagerResponseAt: row.first_manager_response_at ? String(row.first_manager_response_at) : null,
  };
}

export async function markTicketManagerResponse(
  ticketId: number,
  manager: { id: number; username?: string | null },
  at: Date
): Promise<{
  isFirstManagerResponse: boolean;
  firstClientMessageAt: string | null;
  firstManagerResponseAt: string | null;
  lastManagerResponseAt: string | null;
  assignedManagerTelegramId: number | null;
  assignedManagerUsername: string | null;
}> {
  const result = await db.query(
    `WITH prev AS (
        SELECT first_manager_response_at, first_client_message_at
        FROM support_tickets
        WHERE id = $3
      ),
      upd AS (
        UPDATE support_tickets
        SET first_manager_response_at = COALESCE(first_manager_response_at, $1),
            last_manager_response_at = $1,
            assigned_manager_telegram_id = COALESCE(assigned_manager_telegram_id, $2),
            assigned_manager_username = COALESCE(assigned_manager_username, $4),
            updated_at = NOW()
        WHERE id = $3
        RETURNING first_manager_response_at,
                  last_manager_response_at,
                  assigned_manager_telegram_id,
                  assigned_manager_username
      )
      SELECT upd.first_manager_response_at,
             upd.last_manager_response_at,
             upd.assigned_manager_telegram_id,
             upd.assigned_manager_username,
             prev.first_client_message_at,
             (prev.first_manager_response_at IS NULL) AS is_first_manager_response
      FROM upd, prev`,
    [at, manager.id, ticketId, manager.username || null]
  );

  const row = result.rows[0] || {};
  return {
    isFirstManagerResponse: Boolean(row.is_first_manager_response),
    firstClientMessageAt: row.first_client_message_at ? String(row.first_client_message_at) : null,
    firstManagerResponseAt: row.first_manager_response_at ? String(row.first_manager_response_at) : null,
    lastManagerResponseAt: row.last_manager_response_at ? String(row.last_manager_response_at) : null,
    assignedManagerTelegramId: row.assigned_manager_telegram_id ? Number(row.assigned_manager_telegram_id) : null,
    assignedManagerUsername: row.assigned_manager_username || null,
  };
}

export async function assignFirstResponder(
  ticketId: number,
  manager: { id: number; username?: string | null }
): Promise<void> {
  await db.query(
    `UPDATE support_tickets
     SET assigned_manager_telegram_id = COALESCE(assigned_manager_telegram_id, $1),
         assigned_manager_username = COALESCE(assigned_manager_username, $2),
         updated_at = NOW()
     WHERE id = $3`,
    [manager.id, manager.username || null, ticketId]
  );
}

/**
 * Создаёт или переиспользует тему поддержки для клиента и отправляет сообщение «Оплата не прошла».
 * Вызывается при отклонении оплаты менеджером — клиент получает возможность написать в тему.
 */
export async function openPaymentRejectedTopic(
  telegram: Telegram,
  clientTelegramId: number,
  orderNumber: string
): Promise<{ topicOpened: boolean; threadId?: number }> {
  const groupChatId = await resolveSupportGroupChatIdForTelegramId(clientTelegramId);
  if (!groupChatId) {
    logger.warn('openPaymentRejectedTopic: SUPPORT_GROUP_CHAT_ID not configured');
    return { topicOpened: false };
  }

  const groupChatIdNum = Number(groupChatId);

  const userRow = await db.query<{ telegram_username: string | null; name_enc: string | null }>(
    'SELECT telegram_username, name_enc FROM users WHERE telegram_id = $1',
    [clientTelegramId]
  );
  const username = userRow.rows[0]?.telegram_username || null;
  const userLabel = username ? `@${username}` : `id:${clientTelegramId}`;
  const topicName = formatClientTopicName(null, username, clientTelegramId);
  const ensured = await ensurePersistentSupportTicket(
    telegram,
    { id: clientTelegramId, username: username || undefined },
    groupChatIdNum,
    null,
    topicName
  );

  await sendToTopic(
    telegram,
    groupChatId,
    ensured.ticket.threadId,
    `💬 Сообщение от клиента:\n\nОплата не прошла\n\nЗаказ #${orderNumber}\nКлиент: ${userLabel} (id: ${clientTelegramId})\n\n⏱ ${formatSupportDateTime(new Date())}\n\nНапишите ответ в этой теме — бот доставит сообщение клиенту.`
  );

  return { topicOpened: true, threadId: ensured.ticket.threadId };
}

export async function ensurePersistentTicketByThreadId(
  groupChatId: number,
  threadId: number
): Promise<SupportTicket | null> {
  const existingTicket = await getTicketByThreadId(groupChatId, threadId);
  if (existingTicket) {
    return existingTicket;
  }

  const orderTopic = await getOrderTopicByThreadId(groupChatId, threadId);
  const telegramId = orderTopic?.telegram_id != null ? Number(orderTopic.telegram_id) : null;
  if (!telegramId) {
    return null;
  }

  await db.query(
    `UPDATE support_tickets
     SET status = 'closed',
         closed_at = COALESCE(closed_at, NOW()),
         updated_at = NOW()
     WHERE telegram_id = $1
       AND status = 'open'
       AND NOT (group_chat_id = $2 AND thread_id = $3)`,
    [telegramId, groupChatId, threadId]
  );

  const insert = await db.query<{ id: number }>(
    `INSERT INTO support_tickets (
       telegram_id,
       telegram_username,
       customer_name,
       topic_name,
       group_chat_id,
       thread_id,
       status,
       created_at,
       updated_at
     ) VALUES ($1, NULL, NULL, $2, $3, $4, 'open', NOW(), NOW())
     RETURNING id`,
    [telegramId, orderTopic?.topic_name || null, groupChatId, threadId]
  );

  const ticketId = Number(insert.rows[0]?.id || 0);
  if (ticketId) {
    await setSupportSessionActive(telegramId, ticketId);
  }

  return getTicketByThreadId(groupChatId, threadId);
}

export async function reopenTicketForConversation(ticketId: number): Promise<void> {
  await db.query(
    `UPDATE support_tickets
     SET status = 'open',
         closed_at = NULL,
         updated_at = NOW()
     WHERE id = $1`,
    [ticketId]
  );
}

export async function closeTicket(
  ctx: Context,
  ticket: SupportTicket,
  manager?: { id: number; username?: string | null }
): Promise<void> {
  await db.query(
    `UPDATE support_tickets
     SET status = 'closed',
         closed_at = NOW(),
         updated_at = NOW(),
         assigned_manager_telegram_id = COALESCE(assigned_manager_telegram_id, $1),
         assigned_manager_username = COALESCE(assigned_manager_username, $2)
     WHERE id = $3`,
    [manager?.id || null, manager?.username || null, ticket.id]
  );

  await clearSupportSession(ticket.telegramId);

  // Тему в Telegram не закрываем: админ всегда может написать клиенту в той же теме.
  // Статус в БД — closed для учёта; при новом обращении клиента тема переиспользуется (reopen).
}

