import { Markup } from 'telegraf';
import { getBot } from '../bot';
import { config } from '../../config';
import { logger } from '../../utils/logger';
import { db } from '../../database/connection';
import { normalizePhone } from '../../utils/phone';
import { assertOrderTopicNotGeneral, ORDER_GROUP_GENERAL_THREAD_ID } from '../../utils/order-group-guard';
import { isTestOrder } from '../../utils/test-order-guard';
import { piiSearchHash } from '../../services/crypto.service';
import { buildTelegramPrivateTopicLink, buildTopicLinkCallbackData } from '../../utils/telegram-topic-link';

/**
 * Публичная тема «Заказы» (лента): сюда можно слать только короткое уведомление.
 * В forum-группах это может быть НЕ thread_id=1, поэтому используем config.orders.threadId.
 */
const ORDERS_FEED_THREAD_ID = config.orders.threadId ?? ORDER_GROUP_GENERAL_THREAD_ID;
/** General topic thread id (Telegram default forum topic). */
const GENERAL_TOPIC_THREAD_ID = ORDER_GROUP_GENERAL_THREAD_ID;
/** SECURITY: full order must never be sent to General/Orders feed */
const BLOCKED_FULL_ORDER_THREAD_IDS = [GENERAL_TOPIC_THREAD_ID, ORDERS_FEED_THREAD_ID] as const;

/** Клиентская тема: не General (1). В неё отправляем полный заказ и чек. */
function isClientTopic(threadId: number | null | undefined): threadId is number {
  return (
    threadId != null &&
    Number.isFinite(threadId) &&
    threadId !== GENERAL_TOPIC_THREAD_ID &&
    threadId !== ORDERS_FEED_THREAD_ID
  );
}

function generalTopicOrderLinkKeyboard(chatId: number, clientThreadId: number, clientMessageId?: number | null) {
  const url = buildTelegramPrivateTopicLink(chatId, clientThreadId, clientMessageId);
  const rows: ReturnType<typeof Markup.button.url>[][] = [];
  if (url) {
    rows.push([Markup.button.url('Перейти в чат с клиентом', url)]);
  }
  rows.push([Markup.button.callback('Если не открылось на телефоне', buildTopicLinkCallbackData(clientThreadId, clientMessageId)) as any]);
  return Markup.inlineKeyboard(rows as any);
}

/**
 * Telegram hard limit: 4096 chars per message.
 * Split long text into multiple messages to avoid "message is too long" errors.
 */
function splitTelegramMessage(text: string, maxLen = 3900): string[] {
  const raw = String(text ?? '');
  if (raw.length <= maxLen) return [raw];
  const lines = raw.split('\n');
  const parts: string[] = [];
  let buf = '';
  const flush = () => {
    if (buf.trim().length) parts.push(buf);
    buf = '';
  };
  for (const line of lines) {
    // If a single line is too long, hard-split it.
    if (line.length > maxLen) {
      flush();
      for (let i = 0; i < line.length; i += maxLen) {
        parts.push(line.slice(i, i + maxLen));
      }
      continue;
    }
    const next = buf ? `${buf}\n${line}` : line;
    if (next.length > maxLen) {
      flush();
      buf = line;
    } else {
      buf = next;
    }
  }
  flush();
  return parts.length ? parts : [raw.slice(0, maxLen)];
}

async function withTopicAdvisoryLock<T>(
  groupChatId: number,
  lockId: string,
  fn: () => Promise<T>
): Promise<T> {
  // groupChatId is BIGINT (may not fit int4). Use hashtext() to derive int4 keys.
  // This prevents duplicate topics when 2 requests for same client arrive concurrently.
  const keyA = String(groupChatId);
  const keyB = String(lockId || 'unknown');
  try {
    await db.query(`SELECT pg_advisory_lock(hashtext($1), hashtext($2))`, [keyA, keyB]);
    return await fn();
  } finally {
    try {
      await db.query(`SELECT pg_advisory_unlock(hashtext($1), hashtext($2))`, [keyA, keyB]);
    } catch {
      // ignore unlock errors
    }
  }
}

/**
 * Возвращает message_thread_id темы для клиента. Один Telegram ID = одна тема, переиспользуется.
 * Сначала поиск по telegram_id, затем по телефону. Создаёт тему только если ещё нет.
 */
export async function getOrCreateOrderTopic(
  groupChatId: number,
  customerName: string,
  customerPhone: string,
  telegramId?: number | null
): Promise<number | null> {
  const normalized = normalizePhone(customerPhone || '').trim();
  const phoneSearchHash = normalized ? piiSearchHash('phone', normalized) : null;
  const phoneKey = normalized || `unknown-${Date.now()}`;
  const safeTelegramId = telegramId != null && Number.isFinite(telegramId) ? Number(telegramId) : null;
  const topicName =
    safeTelegramId != null
      ? `Клиент ${safeTelegramId}`.slice(0, 128)
      : [customerName || 'Клиент', customerPhone || ''].filter(Boolean).join(' · ').slice(0, 128);

  const lockId = safeTelegramId != null ? `tg:${safeTelegramId}` : phoneSearchHash ? `ph:${phoneSearchHash}` : `pn:${phoneKey}`;

  return await withTopicAdvisoryLock(groupChatId, lockId, async () => {
    async function createClientTopic(): Promise<number | null> {
      const bot = getBot();
      const result = (await (bot.telegram as any).callApi('createForumTopic', {
        chat_id: groupChatId,
        name: topicName,
      })) as { message_thread_id: number };
      const threadId = Number(result.message_thread_id);
      if (threadId === GENERAL_TOPIC_THREAD_ID || threadId === ORDERS_FEED_THREAD_ID) {
        logger.warn('getOrCreateOrderTopic: API returned public topic id, treating as failure', { threadId });
        return null;
      }
      logger.info('Client topic created: topic_id=' + String(threadId), {
        groupChatId,
        telegramId: safeTelegramId ?? null,
        topicName,
      });
      return threadId;
    }

    // 1) Один клиент = один Telegram ID — ищем по telegram_id
    if (safeTelegramId != null) {
      const byTelegram = await db.query<{ message_thread_id: number | null }>(
        `SELECT message_thread_id FROM manager_order_topics WHERE group_chat_id = $1 AND telegram_id = $2 LIMIT 1`,
        [groupChatId, safeTelegramId]
      );
      const tid = byTelegram.rows[0]?.message_thread_id;
      if (isClientTopic(tid)) return tid;
      // Repair legacy/broken mapping
      if (tid != null && Number.isFinite(tid) && (tid === GENERAL_TOPIC_THREAD_ID || tid === ORDERS_FEED_THREAD_ID)) {
        const newTid = await createClientTopic();
        if (isClientTopic(newTid)) {
          await db.query(
            `UPDATE manager_order_topics
             SET topic_name = $1,
                 message_thread_id = $2,
                 client_phone_search_hash = COALESCE(client_phone_search_hash, $3),
                 client_phone_normalized = COALESCE(client_phone_normalized, $4)
             WHERE group_chat_id = $5 AND telegram_id = $6`,
            [topicName, newTid, phoneSearchHash, normalized || null, groupChatId, safeTelegramId]
          );
          return newTid;
        }
      }
    }

    // 2) Ищем по телефону (hash; plaintext не храним — 152-ФЗ)
    if (phoneSearchHash) {
      const byHash = await db.query<{ message_thread_id: number; telegram_id: number | null }>(
        `SELECT message_thread_id, telegram_id FROM manager_order_topics WHERE group_chat_id = $1 AND client_phone_search_hash = $2 LIMIT 1`,
        [groupChatId, phoneSearchHash]
      );
      if (byHash.rows[0]) {
        const row = byHash.rows[0];
        if (isClientTopic(row.message_thread_id)) {
          if (safeTelegramId != null && row.telegram_id == null) {
            await db.query(
              `UPDATE manager_order_topics SET telegram_id = $1 WHERE group_chat_id = $2 AND client_phone_search_hash = $3`,
              [safeTelegramId, groupChatId, phoneSearchHash]
            );
          }
          return row.message_thread_id;
        }
        if (row.message_thread_id === GENERAL_TOPIC_THREAD_ID || row.message_thread_id === ORDERS_FEED_THREAD_ID) {
          const newTid = await createClientTopic();
          if (isClientTopic(newTid)) {
            await db.query(
              `UPDATE manager_order_topics
               SET topic_name = $1,
                   message_thread_id = $2,
                   telegram_id = COALESCE(telegram_id, $3),
                   client_phone_normalized = COALESCE(client_phone_normalized, $4)
               WHERE group_chat_id = $5 AND client_phone_search_hash = $6`,
              [topicName, newTid, safeTelegramId, normalized || null, groupChatId, phoneSearchHash]
            );
            return newTid;
          }
        }
      }
    }

    // 2b) Legacy: по client_phone_normalized
    const byPhone = await db.query<{ message_thread_id: number; telegram_id: number | null }>(
      `SELECT message_thread_id, telegram_id FROM manager_order_topics WHERE group_chat_id = $1 AND client_phone_normalized = $2 LIMIT 1`,
      [groupChatId, phoneKey]
    );
    if (byPhone.rows[0]) {
      const row = byPhone.rows[0];
      if (isClientTopic(row.message_thread_id)) return row.message_thread_id;
      if (row.message_thread_id === GENERAL_TOPIC_THREAD_ID || row.message_thread_id === ORDERS_FEED_THREAD_ID) {
        const newTid = await createClientTopic();
        if (isClientTopic(newTid)) {
          await db.query(
            `UPDATE manager_order_topics
             SET topic_name = $1,
                 message_thread_id = $2,
                 telegram_id = COALESCE(telegram_id, $3),
                 client_phone_search_hash = COALESCE(client_phone_search_hash, $4)
             WHERE group_chat_id = $5 AND client_phone_normalized = $6`,
            [topicName, newTid, safeTelegramId, phoneSearchHash, groupChatId, phoneKey]
          );
          return newTid;
        }
      }
    }

    try {
      const threadId = await createClientTopic();
      if (!isClientTopic(threadId)) return null;

      const insertWithHash = async () => {
        // Prefer upsert by telegram_id when present (prevents duplicates across phone changes).
        if (safeTelegramId != null) {
          await db.query(
            `INSERT INTO manager_order_topics
               (group_chat_id, telegram_id, client_phone_search_hash, client_phone_normalized, topic_name, message_thread_id)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (group_chat_id, telegram_id) WHERE telegram_id IS NOT NULL DO UPDATE SET
               topic_name = EXCLUDED.topic_name,
               message_thread_id = EXCLUDED.message_thread_id,
               client_phone_search_hash = COALESCE(EXCLUDED.client_phone_search_hash, manager_order_topics.client_phone_search_hash),
               client_phone_normalized = COALESCE(EXCLUDED.client_phone_normalized, manager_order_topics.client_phone_normalized)`,
            [groupChatId, safeTelegramId, phoneSearchHash, normalized || null, topicName, threadId]
          );
          return;
        }
        if (phoneSearchHash) {
          await db.query(
            `INSERT INTO manager_order_topics (group_chat_id, telegram_id, client_phone_search_hash, topic_name, message_thread_id)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (group_chat_id, client_phone_search_hash) WHERE client_phone_search_hash IS NOT NULL DO UPDATE SET
               telegram_id = COALESCE(EXCLUDED.telegram_id, manager_order_topics.telegram_id),
               topic_name = EXCLUDED.topic_name,
               message_thread_id = EXCLUDED.message_thread_id`,
            [groupChatId, null, phoneSearchHash, topicName, threadId]
          );
          return;
        }
        await db.query(
          `INSERT INTO manager_order_topics (group_chat_id, telegram_id, client_phone_normalized, topic_name, message_thread_id)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (group_chat_id, client_phone_normalized) DO UPDATE SET
             telegram_id = COALESCE(EXCLUDED.telegram_id, manager_order_topics.telegram_id),
             topic_name = EXCLUDED.topic_name,
             message_thread_id = EXCLUDED.message_thread_id`,
          [groupChatId, null, phoneKey, topicName, threadId]
        );
      };

      try {
        await insertWithHash();
      } catch (insertErr: any) {
        // If server DB is on older schema (no phone hash column), fallback to phone_normalized.
        if (insertErr?.code === '42703' && safeTelegramId == null) {
          await db.query(
            `INSERT INTO manager_order_topics (group_chat_id, telegram_id, client_phone_normalized, topic_name, message_thread_id)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (group_chat_id, client_phone_normalized) DO UPDATE SET
               telegram_id = COALESCE(EXCLUDED.telegram_id, manager_order_topics.telegram_id),
               topic_name = EXCLUDED.topic_name,
               message_thread_id = EXCLUDED.message_thread_id`,
            [groupChatId, null, phoneKey, topicName, threadId]
          );
        } else if (insertErr?.code === '23505') {
          // Race: another request inserted mapping first.
          if (safeTelegramId != null) {
            const again = await db.query<{ message_thread_id: number }>(
              `SELECT message_thread_id FROM manager_order_topics WHERE group_chat_id = $1 AND telegram_id = $2 LIMIT 1`,
              [groupChatId, safeTelegramId]
            );
            const againTid = again.rows[0]?.message_thread_id;
            if (isClientTopic(againTid)) return againTid;
          }
          if (phoneSearchHash) {
            const againHash = await db.query<{ message_thread_id: number }>(
              `SELECT message_thread_id FROM manager_order_topics WHERE group_chat_id = $1 AND client_phone_search_hash = $2 LIMIT 1`,
              [groupChatId, phoneSearchHash]
            );
            const tid = againHash.rows[0]?.message_thread_id;
            if (isClientTopic(tid)) return tid;
          }
          const againPhone = await db.query<{ message_thread_id: number }>(
            `SELECT message_thread_id FROM manager_order_topics WHERE group_chat_id = $1 AND client_phone_normalized = $2 LIMIT 1`,
            [groupChatId, phoneKey]
          );
          const phoneTid = againPhone.rows[0]?.message_thread_id;
          if (isClientTopic(phoneTid)) return phoneTid;
          throw insertErr;
        } else {
          throw insertErr;
        }
      }

      return threadId;
    } catch (err) {
      logger.warn('getOrCreateOrderTopic: createForumTopic failed', {
        groupChatId,
        telegramId: safeTelegramId,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  });
}

/** Обновляет last_activity_at темы заказа (для автозакрытия через 2 ч). */
async function touchOrderTopic(groupChatId: number, messageThreadId: number): Promise<void> {
  try {
    await db.query(
      `UPDATE manager_order_topics SET last_activity_at = NOW() WHERE group_chat_id = $1 AND message_thread_id = $2`,
      [groupChatId, messageThreadId]
    );
  } catch (e) {
    logger.warn('touchOrderTopic failed', { groupChatId, messageThreadId, error: e });
  }
}

/**
 * При подтверждении оплаты менеджером в общую группу «Заказы» ничего не отправляем:
 * вся коммуникация по заказу (в т.ч. подтверждение оплаты) — только в тему клиента.
 * Сообщение с чеком уже в теме и редактируется по нажатию кнопки.
 */
export async function notifyGeneralTopicOrderConfirmed(
  _orderId: number,
  _managerLabel: string
): Promise<void> {
  // No-op: не дублируем подтверждение оплаты в общую тему.
}

interface NewOrderNotification {
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  total: number;
  itemsCount: number;
  deliveryType: string;
}

export async function notifyManagerNewOrder(order: NewOrderNotification): Promise<void> {
  try {
    const bot = getBot();
    
    const message = 
      `🆕 НОВЫЙ ЗАКАЗ\n\n` +
      `📦 Номер заказа: #${order.orderNumber}\n` +
      `👤 Клиент: ${order.customerName}\n` +
      `📱 Телефон: ${order.customerPhone}\n` +
      `💰 Сумма: ${order.total.toFixed(2)} ₽\n` +
      `📦 Товаров: ${order.itemsCount}\n` +
      `🚚 Тип доставки: ${order.deliveryType === 'delivery' ? 'Доставка' : 'Самовывоз'}\n\n` +
      `Заказ создан через Telegram Bot.`;

    // Отправка уведомления всем менеджерам
    for (const managerId of config.managers.telegramIds) {
      try {
        await bot.telegram.sendMessage(parseInt(managerId), message);
        logger.info(`New order notification sent to manager ${managerId}`);
      } catch (error) {
        logger.error(`Failed to send notification to manager ${managerId}:`, error);
      }
    }
  } catch (error) {
    logger.error('Failed to send manager notification:', error);
  }
}

interface PaymentRequestNotification {
  orderId: number;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  customerTelegramId?: number;
  customerTelegramUsername?: string;
  deliveryType: string;
  deliveryAddress?: {
    city: string;
    street: string;
    house: string;
    apartment?: string;
  };
  deliveryDate: string;
  deliveryTime: string;
  recipientName: string;
  recipientPhone: string;
  cardText?: string;
  comment?: string;
  subtotal: number;
  serviceFee: number;
  deliveryCost: number;
  deliveryExtraCost?: number;
  bonusUsed?: number;
  total: number;
  promocodeCode?: string | null;
  promocodeDiscountAmount?: number;
  items: Array<{
    productId: number;
    productName: string;
    price: number;
    quantity: number;
    image?: string | null;
  }>;
}

interface PaymentReceiptNotification {
  orderId: number;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  customerTelegramId?: number;
  customerTelegramUsername?: string;
  imageBuffer: Buffer;
  fileName?: string;
}

const formatAddress = (address?: PaymentRequestNotification['deliveryAddress']): string => {
  if (!address) {
    return 'Самовывоз';
  }
  const parts = [address.city, address.street, address.house].filter(Boolean);
  if (address.apartment) {
    parts.push(`кв. ${address.apartment}`);
  }
  return parts.join(', ');
};

const formatTelegramContact = (telegramId?: number, telegramUsername?: string): string | null => {
  if (telegramUsername) {
    return `@${telegramUsername}`;
  }
  if (telegramId) {
    return `tg://user?id=${telegramId}`;
  }
  return null;
};

/** Делает URL изображения абсолютным для отправки в Telegram. */
function resolveProductImageUrl(url: string): string {
  const trimmed = url.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  const base = (config.apiUrl || 'http://localhost:3000').replace(/\/$/, '');
  const path = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return `${base}${path}`;
}

async function sendFullOrderToClientTopic(
  bot: ReturnType<typeof getBot>,
  chatId: number,
  clientThreadId: number,
  order: PaymentRequestNotification,
  message: string,
  keyboard: ReturnType<typeof Markup.inlineKeyboard>
): Promise<{ sentMessageId: number }> {
  // SECURITY: full order must never be sent to General
  // DO NOT SEND FULL ORDER TO GENERAL. Guard: throws if threadId === 1.
  assertOrderTopicNotGeneral(clientThreadId, 'sendFullOrderToClientTopic', BLOCKED_FULL_ORDER_THREAD_IDS as unknown as number[]);
  const threadOpt = { message_thread_id: clientThreadId };

  // Первое сообщение в теме — фото первого товара (если есть), чтобы первое изображение не терялось
  const firstItemWithImage = order.items.find(
    (item) => item.image && typeof item.image === 'string' && item.image.trim().length > 0
  );
  if (firstItemWithImage) {
    try {
      const imageUrl = resolveProductImageUrl(firstItemWithImage.image!.trim());
      await bot.telegram.sendPhoto(chatId, imageUrl, {
        caption: `🖼 ${firstItemWithImage.productName} × ${firstItemWithImage.quantity}`,
        ...threadOpt,
      });
    } catch (photoError) {
      logger.warn('Failed to send first product image to client topic', { orderNumber: order.orderNumber, productName: firstItemWithImage.productName, error: photoError });
    }
  }

  // Main order text can exceed Telegram limit (4096). Send in chunks.
  // Attach keyboard only to the first message so buttons are always present.
  let sentMessageId: number | null = null;
  try {
    const parts = splitTelegramMessage(message);
    const first = await bot.telegram.sendMessage(chatId, parts[0], {
      ...threadOpt,
      reply_markup: keyboard.reply_markup,
    });
    sentMessageId = first.message_id;
    for (let i = 1; i < parts.length; i += 1) {
      await bot.telegram.sendMessage(chatId, parts[i], threadOpt);
    }
  } catch (sendError) {
    logger.error('Failed to send full order text to client topic; sending fallback short message', {
      orderId: order.orderId,
      orderNumber: order.orderNumber,
      clientThreadId,
      error: sendError instanceof Error ? sendError.message : String(sendError),
    });
    // Fallback: keep topic non-empty and provide manager actions.
    const fallback =
      `💳 ОЖИДАНИЕ ОПЛАТЫ\n` +
      `📦 Заказ: #${order.orderNumber}\n` +
      `👤 Клиент: ${order.customerName}\n` +
      `📱 Телефон: ${order.customerPhone}\n` +
      `💰 Итого: ${order.total.toFixed(2)} ₽\n\n` +
      `⚠️ Детали заказа не удалось отправить одним сообщением (лимит Telegram/ошибка сети).\n` +
      `Проверьте детали в ЛС менеджерам или повторите попытку позже.`;
    const sent = await bot.telegram.sendMessage(chatId, fallback, {
      ...threadOpt,
      reply_markup: keyboard.reply_markup,
    });
    sentMessageId = sent.message_id;
  }

  // Остальные фото товаров — в ту же тему (первое уже отправлено выше)
  for (const item of order.items) {
    if (item === firstItemWithImage) continue;
    const img = item.image && typeof item.image === 'string' && item.image.trim().length > 0 ? item.image.trim() : null;
    if (!img) continue;
    try {
      const imageUrl = resolveProductImageUrl(img);
      await bot.telegram.sendPhoto(chatId, imageUrl, {
        caption: `🖼 ${item.productName} × ${item.quantity}`,
        ...threadOpt,
      });
    } catch (photoError) {
      logger.warn('Failed to send product image to client topic', { orderNumber: order.orderNumber, productName: item.productName, error: photoError });
    }
  }

  return { sentMessageId: Number(sentMessageId) };
}

async function sendBackupFullOrderToOrdersFeed(
  bot: ReturnType<typeof getBot>,
  chatId: number,
  ordersChatIsForum: boolean,
  clientThreadId: number,
  clientMessageId: number | null,
  message: string,
  cancelCallback: string
): Promise<void> {
  // User-requested redundancy: also send full order into the Orders feed topic (#Заказы).
  // This is a safety net if client topic delivery fails or managers miss DMs.
  const parts = splitTelegramMessage(message);
  const where = ordersChatIsForum ? { message_thread_id: ORDERS_FEED_THREAD_ID } : {};
  const topicUrl = buildTelegramPrivateTopicLink(chatId, clientThreadId, clientMessageId);
  const keyboard = Markup.inlineKeyboard([
    ...(topicUrl ? [[Markup.button.url('Перейти в тему клиента', topicUrl)]] : []),
    [Markup.button.callback('Если не открылось на телефоне', buildTopicLinkCallbackData(clientThreadId, clientMessageId))],
    [Markup.button.callback('❌ Отменить заказ', cancelCallback)],
  ]);
  try {
    await bot.telegram.sendMessage(chatId, `🛟 РЕЗЕРВ: ПОЛНЫЙ ЗАКАЗ\n\n${parts[0]}`, {
      ...where,
      reply_markup: keyboard.reply_markup,
    });
    for (let i = 1; i < parts.length; i += 1) {
      await bot.telegram.sendMessage(chatId, parts[i], where as any);
    }
  } catch (e) {
    logger.warn('Backup full order to Orders feed failed', {
      chatId,
      clientThreadId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

export async function notifyManagerPaymentRequest(order: PaymentRequestNotification): Promise<void> {
  try {
    const chatId = config.orders.groupChatId ?? Number(config.managers.groupChatId);
    const bot = getBot();

    // Если группа не в режиме «Темы» (форум), полный заказ в группу не отправляем — иначе всё попадает в общий чат.
    let ordersChatIsForum = false;
    if (Number.isFinite(chatId)) {
      try {
        const chatInfo = await bot.telegram.getChat(Number(chatId));
        ordersChatIsForum = Boolean((chatInfo as { is_forum?: boolean })?.is_forum);
        if (!ordersChatIsForum) {
          logger.warn('Orders group is not a forum (Topics disabled); full order will not be sent to group', {
            orderId: order.orderId,
            orderNumber: order.orderNumber,
          });
        }
      } catch (e) {
        logger.warn('Could not get orders chat info; assuming no forum', {
          orderId: order.orderId,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    // Тема на клиента: все уведомления по заказу — в эту тему (только если группа с темами)
    const clientThreadId =
      Number.isFinite(chatId) && ordersChatIsForum
        ? await getOrCreateOrderTopic(chatId, order.customerName, order.customerPhone, order.customerTelegramId)
        : null;
    const itemsText = order.items
      .map(
        (item) =>
          `• ${item.productName} × ${item.quantity} = ${(item.price * item.quantity).toFixed(2)} ₽`
      )
      .join('\n');

    const deliveryLineTotal = Math.max(0, Number(order.deliveryCost || 0) + Number(order.deliveryExtraCost || 0));
    const message =
      `💳 ОЖИДАНИЕ ОПЛАТЫ\n` +
      `Клиент приступил к оплате.\n\n` +
      `📦 Заказ: #${order.orderNumber}\n` +
      `👤 Клиент: ${order.customerName}\n` +
      `📱 Телефон: ${order.customerPhone}\n` +
      `${formatTelegramContact(order.customerTelegramId, order.customerTelegramUsername)
        ? `💬 Telegram: ${formatTelegramContact(order.customerTelegramId, order.customerTelegramUsername)}\n`
        : ''}` +
      `${order.customerEmail ? `✉️ Email: ${order.customerEmail}\n` : ''}` +
      `🚚 Получение: ${order.deliveryType === 'delivery' ? 'Доставка' : 'Самовывоз'}\n` +
      `📍 Адрес: ${formatAddress(order.deliveryAddress)}\n` +
      `🗓 Дата/время: ${order.deliveryDate} ${order.deliveryTime}\n` +
      `🎁 Получатель: ${order.recipientName} (${order.recipientPhone})\n` +
      `💌 Текст открытки: ${order.cardText || '—'}\n` +
      `${order.comment ? `📝 Комментарий: ${order.comment}\n` : ''}` +
      `\n🧾 Состав заказа:\n${itemsText}\n\n` +
      `💐 Стоимость товаров: ${order.subtotal.toFixed(2)} ₽\n` +
      `🧰 Сервисный сбор: ${order.serviceFee.toFixed(2)} ₽\n` +
      (deliveryLineTotal > 0 ? `🚚 Доставка: ${deliveryLineTotal.toFixed(2)} ₽\n` : '') +
      ((order.bonusUsed ?? 0) > 0 ? `🎁 Списано бонусами: −${Number(order.bonusUsed).toFixed(0)} ₽\n` : '') +
      (order.promocodeCode && (order.promocodeDiscountAmount ?? 0) > 0
        ? `🎟 Промокод: ${order.promocodeCode} (−${Number(order.promocodeDiscountAmount).toFixed(0)} ₽)\n`
        : '') +
      `\n💰 Итого: ${order.total.toFixed(2)} ₽\n\n` +
      `После получения чека об оплате подтвердите статус.`;

    // Кнопка «Отменить заказ» (доступна 2 часа, затем скрывается по крону)
    const cancelCallback = `manager_cancel_order:${order.orderId}`;
    const keyboard = Markup.inlineKeyboard([
      Markup.button.callback('❌ Отменить заказ', cancelCallback),
    ]);

    const sendToManagers = async () => {
      if (!config.managers.telegramIds.length) {
        logger.warn('Manager telegram ids are not configured');
        return;
      }
      for (const managerId of config.managers.telegramIds) {
        try {
          await bot.telegram.sendMessage(parseInt(managerId, 10), message);
        } catch (error) {
          logger.error(`Failed to send payment request to manager ${managerId}:`, error);
        }
      }
    };

    if (!Number.isFinite(chatId)) {
      logger.warn('Manager group chat id is not configured');
      await sendToManagers();
      return;
    }

    // Fallback: if client topic not found or is General — do NOT send full order to General; only short line + managers.
    // Полный заказ — только в персональную тему клиента. В General (thread_id=1) — никогда.
    if (!isClientTopic(clientThreadId)) {
      logger.warn('Order topic not created or is General, sending to managers only', { orderId: order.orderId, orderNumber: order.orderNumber, clientThreadId: clientThreadId ?? null });
      await sendToManagers();
      if (!isTestOrder(order.comment, order.cardText)) {
        try {
          const shortNotification =
            `🛒 Новый заказ оформлен\n` +
            `Клиент: ${order.customerName || 'Клиент'}\n` +
            `Сумма: ${order.total.toFixed(0)} ₽\n` +
            `Перейти к заказу: тема не создана, детали в ЛС менеджерам`;
          await bot.telegram.sendMessage(chatId, shortNotification, ordersChatIsForum ? { message_thread_id: ORDERS_FEED_THREAD_ID } : {});
          logger.info('Order short notification sent to General (no client topic)', { orderId: order.orderId, orderNumber: order.orderNumber });
        } catch (e) {
          logger.warn('Failed to send short order notification to general topic', { orderId: order.orderId, error: e });
        }
      } else {
        logger.info('Test order: skipping short notification to General (no client topic)', { orderId: order.orderId, orderNumber: order.orderNumber });
      }
      return;
    }

    // Жёсткая защита: ни при каких условиях не слать полный заказ в General
    const safeThreadId = Number(clientThreadId);
    if (safeThreadId === GENERAL_TOPIC_THREAD_ID || safeThreadId === ORDERS_FEED_THREAD_ID || !Number.isFinite(safeThreadId)) {
      logger.error('Order notifications: client thread is General or invalid, sending to managers only', { orderId: order.orderId, orderNumber: order.orderNumber, clientThreadId });
      await sendToManagers();
      if (!isTestOrder(order.comment, order.cardText)) {
        try {
          await bot.telegram.sendMessage(chatId, `🛒 Новый заказ #${order.orderNumber} — ${order.customerName || 'Клиент'} — ${order.total.toFixed(0)} ₽. Детали в ЛС.`, {
            message_thread_id: ORDERS_FEED_THREAD_ID,
          });
          logger.info('Order short notification sent to General (client thread invalid)', { orderId: order.orderId, orderNumber: order.orderNumber });
        } catch (e) {
          logger.warn('Failed to send short order notification', { orderId: order.orderId, error: e });
        }
      } else {
        logger.info('Test order: skipping short notification to General (client thread invalid)', { orderId: order.orderId, orderNumber: order.orderNumber });
      }
      return;
    }

    try {
      logger.info('Order will be sent to client topic only (not General)', { orderId: order.orderId, orderNumber: order.orderNumber, threadId: safeThreadId });

      const { sentMessageId } = await sendFullOrderToClientTopic(bot, chatId, safeThreadId, order, message, keyboard);
      logger.info('Payment request sent to client topic', { orderId: order.orderId, orderNumber: order.orderNumber, threadId: safeThreadId });

      await db.query(
        `UPDATE orders SET manager_notification_chat_id = $1, manager_notification_message_id = $2, manager_notification_thread_id = $4 WHERE id = $3`,
        [chatId, sentMessageId, order.orderId, safeThreadId]
      );
      void touchOrderTopic(chatId, safeThreadId);

      // Redundancy (user request): also send the full order to the Orders feed topic.
      await sendBackupFullOrderToOrdersFeed(
        bot,
        chatId,
        ordersChatIsForum,
        safeThreadId,
        sentMessageId,
        message,
        cancelCallback
      );

      // В общую тему «Заказы» — только краткое уведомление (тестовые заказы не слать в General)
      if (!isTestOrder(order.comment, order.cardText)) {
        try {
          const shortNotification =
            `🛒 Новый заказ оформлен\n` +
            `Клиент: ${order.customerName || 'Клиент'}\n` +
            `Сумма: ${order.total.toFixed(0)} ₽`;
          await bot.telegram.sendMessage(chatId, shortNotification, {
            message_thread_id: ORDERS_FEED_THREAD_ID,
            reply_markup: generalTopicOrderLinkKeyboard(chatId, safeThreadId, sentMessageId).reply_markup,
          });
          logger.info('Order short notification sent to General', { orderNumber: order.orderNumber, clientTopicId: safeThreadId });
        } catch (shortErr) {
          logger.warn('Failed to send short order notification to general topic', { orderId: order.orderId, error: shortErr });
        }
      } else {
        logger.info('Test order: skipping short notification to General', { orderNumber: order.orderNumber, orderId: order.orderId });
      }
    } catch (error) {
      logger.error('Failed to send payment request to manager group:', error);
      await sendToManagers();
      // Even if sending to client topic failed, try to put full order into Orders feed as a backup.
      if (isClientTopic(clientThreadId)) {
        await sendBackupFullOrderToOrdersFeed(
          bot,
          chatId,
          ordersChatIsForum,
          Number(clientThreadId),
          null,
          message,
          cancelCallback
        );
      }
      // If full order failed to send to client topic (permissions/network), still send short notification to orders feed.
      if (!isTestOrder(order.comment, order.cardText)) {
        try {
          const shortNotification =
            `🛒 Новый заказ оформлен\n` +
            `Клиент: ${order.customerName || 'Клиент'}\n` +
            `Сумма: ${order.total.toFixed(0)} ₽\n` +
            `Детали: временно недоступны в теме (смотрите ЛС менеджерам)`;
          await bot.telegram.sendMessage(chatId, shortNotification, ordersChatIsForum ? { message_thread_id: ORDERS_FEED_THREAD_ID } : {});
        } catch (e) {
          logger.warn('Failed to send short order notification after full send failure', { orderId: order.orderId, error: e });
        }
      }
    }
  } catch (error) {
    logger.error('Failed to send payment request to managers:', error);
  }
}

export async function notifyManagerPaymentReceipt(
  receipt: PaymentReceiptNotification
): Promise<void> {
  try {
    const chatId = config.orders.groupChatId ?? Number(config.managers.groupChatId);
    const bot = getBot();
    const orderRow = await db.query<{ manager_notification_thread_id: number | null }>(
      `SELECT manager_notification_thread_id FROM orders WHERE id = $1`,
      [receipt.orderId]
    );
    // SECURITY: full order must never be sent to General/Orders feed.
    // Receipt = full content → only to client topic (never to public threads).
    const rawThreadId = orderRow.rows[0]?.manager_notification_thread_id ?? undefined;
    let threadId =
      rawThreadId != null &&
      Number.isFinite(rawThreadId) &&
      rawThreadId !== GENERAL_TOPIC_THREAD_ID &&
      rawThreadId !== ORDERS_FEED_THREAD_ID
        ? rawThreadId
        : undefined;
    const caption =
      `🧾 ЧЕК ПО ОПЛАТЕ\n` +
      `Заказ: #${receipt.orderNumber}\n` +
      `👤 Клиент: ${receipt.customerName}\n` +
      `📱 Телефон: ${receipt.customerPhone}\n` +
      `${formatTelegramContact(receipt.customerTelegramId, receipt.customerTelegramUsername)
        ? `💬 Telegram: ${formatTelegramContact(receipt.customerTelegramId, receipt.customerTelegramUsername)}\n`
        : ''}` +
      `Проверьте оплату и подтвердите заказ.`;

    // Добавляем кнопки подтверждения оплаты к сообщению с чеком
    const confirmCallback = `payment_confirm:${receipt.orderId}`;
    const rejectCallback = `payment_reject:${receipt.orderId}`;
    
    logger.info('Creating payment buttons', {
      orderId: receipt.orderId,
      orderNumber: receipt.orderNumber,
      confirmCallback,
      rejectCallback,
    });
    
    const keyboard = Markup.inlineKeyboard([
      Markup.button.callback('✅ Подтвердить оплату', confirmCallback),
      Markup.button.callback('❌ Не оплачено', rejectCallback),
    ]);
    
    logger.debug('Keyboard created', {
      keyboard: JSON.stringify(keyboard.reply_markup),
      inlineKeyboard: keyboard.reply_markup?.inline_keyboard,
    });

    const sendToManagers = async () => {
      if (!config.managers.telegramIds.length) {
        logger.warn('Manager telegram ids are not configured');
        return;
      }
      for (const managerId of config.managers.telegramIds) {
        try {
          await bot.telegram.sendPhoto(
            parseInt(managerId, 10),
            { source: receipt.imageBuffer, filename: receipt.fileName || 'receipt.jpg' },
            { 
              caption,
              reply_markup: keyboard.reply_markup
            }
          );
          logger.info(`Payment receipt sent to manager ${managerId} for order ${receipt.orderNumber}`);
        } catch (error) {
          logger.error(`Failed to send receipt to manager ${managerId}:`, {
            error,
            managerId,
            orderId: receipt.orderId,
            errorMessage: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined
          });
        }
      }
    };

    if (!Number.isFinite(chatId)) {
      logger.warn('Manager group chat id is not configured');
      await sendToManagers();
      return;
    }

    // HARDENING: If the order doesn't have a safe client topic recorded (or it was recorded as a public thread),
    // try to resolve/create a per-client topic now. This fixes legacy orders and prevents any receipt leak to #Заказы.
    if (!isClientTopic(threadId)) {
      try {
        const created = await getOrCreateOrderTopic(
          Number(chatId),
          receipt.customerName,
          receipt.customerPhone,
          receipt.customerTelegramId ?? null
        );
        if (isClientTopic(created)) {
          threadId = created;
          await db.query(`UPDATE orders SET manager_notification_thread_id = $1 WHERE id = $2`, [threadId, receipt.orderId]);
          logger.info('Receipt: resolved client topic for legacy/missing order thread', {
            orderId: receipt.orderId,
            orderNumber: receipt.orderNumber,
            threadId,
          });
        }
      } catch (e) {
        logger.warn('Receipt: failed to resolve/create client topic; will send to managers only', {
          orderId: receipt.orderId,
          orderNumber: receipt.orderNumber,
          error: e instanceof Error ? e.message : String(e),
        });
      }
    }

    if (!isClientTopic(threadId)) {
      logger.warn('No client topic for receipt, sending to managers only', {
        orderId: receipt.orderId,
        orderNumber: receipt.orderNumber,
        threadId: threadId ?? null,
      });
      await sendToManagers();
      return;
    }

    const receiptThreadId = Number(threadId);
    if (receiptThreadId === GENERAL_TOPIC_THREAD_ID || receiptThreadId === ORDERS_FEED_THREAD_ID || !Number.isFinite(receiptThreadId)) {
      logger.error('Receipt: thread is General or invalid, not sending to group', { orderId: receipt.orderId, orderNumber: receipt.orderNumber, threadId });
      await sendToManagers();
      return;
    }

    try {
      // SECURITY: full order must never be sent to General/Orders feed
      assertOrderTopicNotGeneral(receiptThreadId, 'notifyManagerPaymentReceipt', BLOCKED_FULL_ORDER_THREAD_IDS as unknown as number[]);
      logger.info('Sending receipt to client topic only (not General)', {
        orderId: receipt.orderId,
        orderNumber: receipt.orderNumber,
        chatId,
        threadId: receiptThreadId,
      });
      void touchOrderTopic(chatId, receiptThreadId);

      const result = await bot.telegram.sendPhoto(
        chatId,
        { source: receipt.imageBuffer, filename: receipt.fileName || 'receipt.jpg' },
        {
          caption,
          reply_markup: keyboard.reply_markup,
          message_thread_id: receiptThreadId,
        }
      );
      
      logger.info(`Payment receipt sent to manager group for order ${receipt.orderNumber}`, {
        messageId: result.message_id,
        chatId: result.chat.id,
        orderId: receipt.orderId,
        hasPhoto: !!result.photo,
        photoCount: result.photo?.length || 0
      });
    } catch (error) {
      logger.error('Failed to send payment receipt to manager group:', {
        error,
        chatId,
        orderId: receipt.orderId,
        orderNumber: receipt.orderNumber,
        imageBufferSize: receipt.imageBuffer.length,
        errorMessage: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined
      });
      await sendToManagers();
    }
  } catch (error) {
    logger.error('Failed to send payment receipt to managers:', error);
  }
}
