import { Context } from 'telegraf';
import { db } from '../../database/connection';
import { config } from '../../config';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../../utils/constants';
import { logger } from '../../utils/logger';
import { getLoyaltyInfoByTelegramId, upsertUserFromTelegram } from '../../services/loyalty.service';
import { refundOrderBonusesIfSpent, spendOrderBonusesIfNeeded } from '../../services/order-bonus.service';
import {
  clearSupportPending,
  clearSupportSession,
  closeTicket,
  getOpenTicketByTelegramId,
  openPaymentRejectedTopic,
  setSupportPending,
} from '../support/support.service';
import { customerData } from '../../config/customer-data';
import { sendWelcomeWithCatalog } from '../commands/start';
import { buildTelegramPrivateTopicLink, parseTopicLinkCallbackData } from '../../utils/telegram-topic-link';

function serializeTelegramError(err: unknown): Record<string, unknown> {
  if (!err || typeof err !== 'object') {
    return { errorType: typeof err, error: String(err) };
  }
  const anyErr = err as any;
  const response = anyErr?.response;
  const on = anyErr?.on;
  return {
    name: typeof anyErr?.name === 'string' ? anyErr.name : undefined,
    message: typeof anyErr?.message === 'string' ? anyErr.message : String(err),
    code: typeof anyErr?.code === 'string' ? anyErr.code : undefined,
    // Telegraf often provides: { response: { ok, error_code, description }, on: { method, payload } }
    tg: response
      ? {
          ok: response.ok,
          error_code: response.error_code,
          description: response.description,
          parameters: response.parameters,
        }
      : undefined,
    on: on ? { method: on.method } : undefined,
  };
}

function getAllowedManagerChatIds(): number[] {
  const values = [config.orders.groupChatId, config.support.groupChatId, Number(config.managers.groupChatId)];
  return [...new Set(values.filter((value): value is number => Number.isFinite(value)))];
}

export async function handleCallback(ctx: Context): Promise<void> {
  // Логируем ВСЕ callback запросы в самом начале для диагностики
  logger.info('=== CALLBACK RECEIVED ===', {
    hasCallbackQuery: !!ctx.callbackQuery,
    callbackQueryType: ctx.callbackQuery ? typeof ctx.callbackQuery : 'none',
    fromId: ctx.from?.id,
    fromUsername: ctx.from?.username,
    fromFirstName: ctx.from?.first_name,
    messageId: (ctx.callbackQuery as any)?.message?.message_id,
    chatId: (ctx.callbackQuery as any)?.message?.chat?.id,
    rawCallbackData: (ctx.callbackQuery as any)?.data,
  });

  const callbackQuery = ctx.callbackQuery;
  if (!callbackQuery || !('data' in callbackQuery)) {
    logger.warn('Callback query without data', { 
      callbackQuery,
      callbackQueryKeys: callbackQuery ? Object.keys(callbackQuery) : [],
    });
    try {
      await ctx.answerCbQuery('Неизвестная команда');
    } catch (error) {
      logger.error('Failed to answer callback query (no data)', error);
    }
    return;
  }

  const callbackData = callbackQuery.data as string;

  if (callbackData === 'privacy_accept') {
    const user = ctx.from;
    const fromId = user?.id;
    if (!fromId || !user) {
      try { await ctx.answerCbQuery('Ошибка'); } catch { /* ignore */ }
      return;
    }
    try {
      // Гарантируем, что пользователь существует в БД (и записан в ожидаемом формате).
      await upsertUserFromTelegram({
        id: fromId,
        username: user.username ?? undefined,
        first_name: user.first_name ?? undefined,
        last_name: user.last_name ?? undefined,
      });

      const updated = await db.query(
        `UPDATE users
         SET privacy_policy_accepted_at = NOW(),
             updated_at = NOW()
         WHERE telegram_id = $1
         RETURNING privacy_policy_accepted_at`,
        [fromId]
      );
      if (!updated.rows[0]?.privacy_policy_accepted_at) {
        throw new Error('privacy_accept: update returned no rows');
      }
      await ctx.answerCbQuery('Спасибо! Добро пожаловать.');
      const firstName = ctx.from?.first_name || 'друг';
      await sendWelcomeWithCatalog(ctx, firstName);
    } catch (err) {
      logger.error('privacy_accept failed', { fromId, error: err });
      try { await ctx.answerCbQuery('Не удалось. Попробуйте ещё раз.'); } catch { /* ignore */ }
    }
    return;
  }

  if (!callbackData) {
    logger.warn('Empty callback data', { 
      callbackQuery,
      callbackQueryData: callbackQuery.data,
      callbackQueryDataType: typeof callbackQuery.data,
    });
    try {
      await ctx.answerCbQuery('Неизвестная команда');
    } catch (error) {
      logger.error('Failed to answer callback query (empty data)', error);
    }
    return;
  }

  logger.info('Received callback', { 
    callbackData, 
    from: ctx.from?.id, 
    username: ctx.from?.username,
    messageId: (ctx.callbackQuery as any)?.message?.message_id,
    chatId: (ctx.callbackQuery as any)?.message?.chat?.id,
    hasPhoto: !!(ctx.callbackQuery as any)?.message?.photo
  });

  // --- Support callbacks: menu_support = full flow (like /support); support_ask = only prompt (button already shown) ---
  if (callbackData === 'menu_support') {
    const user = ctx.from;
    if (!user?.id) {
      await ctx.answerCbQuery('Неизвестная команда');
      return;
    }
    try {
      await clearSupportSession(user.id);
      await setSupportPending(user.id);
      await ctx.reply(customerData.botMessages.supportPrompt);
      await ctx.reply(customerData.botMessages.supportCallManager, {
        reply_markup: {
          inline_keyboard: [[{ text: 'Позвать менеджера 👩‍💻', callback_data: 'support_ask' }]],
        },
      });
      await ctx.answerCbQuery();
    } catch (err) {
      logger.error('menu_support callback failed', {
        telegramId: user.id,
        error: serializeTelegramError(err),
      });
      await ctx.answerCbQuery('Не удалось. Попробуйте ещё раз.');
    }
    return;
  }

  if (callbackData === 'support_ask') {
    const user = ctx.from;
    if (!user?.id) {
      await ctx.answerCbQuery('Неизвестная команда');
      return;
    }
    try {
      await clearSupportSession(user.id);
      await setSupportPending(user.id);
      await ctx.reply(customerData.botMessages.supportPrompt);
      await ctx.answerCbQuery();
    } catch (err) {
      logger.error('support_ask callback failed', {
        telegramId: user.id,
        error: serializeTelegramError(err),
      });
      await ctx.answerCbQuery('Не удалось. Попробуйте ещё раз.');
    }
    return;
  }

  if (callbackData === 'support_close') {
    const user = ctx.from;
    if (!user) {
      await ctx.answerCbQuery('Неизвестная команда');
      return;
    }

    try {
      await clearSupportPending(user.id);
      const ticket = await getOpenTicketByTelegramId(user.id);
      if (ticket) {
        await closeTicket(ctx, ticket, undefined);
      } else {
        await clearSupportSession(user.id);
      }

      try {
        await (ctx as any).editMessageReplyMarkup({ inline_keyboard: [] });
      } catch {
        // ignore
      }
      // Do not notify client: close silently
      await ctx.answerCbQuery();
    } catch (error) {
      logger.error('Failed to close support via callback', {
        error: error instanceof Error ? error.message : String(error),
        telegramId: user.id,
      });
      await ctx.answerCbQuery();
    }
    return;
  }

  const topicLinkPayload = parseTopicLinkCallbackData(callbackData);
  if (topicLinkPayload) {
    const messageChatId = (ctx.callbackQuery as any)?.message?.chat?.id;
    const sourceThreadId = (ctx.callbackQuery as any)?.message?.message_thread_id;

    if (messageChatId == null) {
      await ctx.answerCbQuery('Ссылка недоступна');
      return;
    }

    const url = buildTelegramPrivateTopicLink(
      Number(messageChatId),
      topicLinkPayload.threadId,
      topicLinkPayload.messageId
    );

    if (!url) {
      await ctx.answerCbQuery('Ссылка недоступна');
      return;
    }

    try {
      await ctx.telegram.sendMessage(
        Number(messageChatId),
        `Ссылка на чат клиента:\n${url}\n\nЕсли кнопка не открывается на телефоне, нажмите на эту ссылку как на обычное сообщение.`,
        {
          ...(sourceThreadId ? { message_thread_id: Number(sourceThreadId) } : {}),
          disable_web_page_preview: true,
        } as any
      );
      await ctx.answerCbQuery('Ссылка отправлена сообщением');
    } catch (err) {
      logger.warn('Failed to send topic link fallback', {
        chatId: messageChatId,
        threadId: topicLinkPayload.threadId,
        messageId: topicLinkPayload.messageId,
        error: err instanceof Error ? err.message : String(err),
      });
      await ctx.answerCbQuery('Не удалось отправить ссылку');
    }
    return;
  }

  // --- Manager: отменить заказ (кнопка доступна 2 часа) ---
  const managerCancelPrefix = 'manager_cancel_order:';
  if (callbackData.startsWith(managerCancelPrefix)) {
    const orderId = parseInt(callbackData.slice(managerCancelPrefix.length), 10);
    const messageChatId = (ctx.callbackQuery as any)?.message?.chat?.id;

    if (Number.isNaN(orderId) || messageChatId == null) {
      await ctx.answerCbQuery('Действие недоступно');
      return;
    }

    const TWO_HOURS_MS = 2 * 60 * 60 * 1000;
    const orderRow = await db.query(
      `SELECT id, order_number, status, created_at, user_id, bonus_used, bonus_accrued,
              manager_notification_chat_id, manager_notification_message_id
       FROM orders WHERE id = $1`,
      [orderId]
    );
    if (!orderRow.rows.length) {
      await ctx.answerCbQuery('Заказ не найден');
      return;
    }
    const order = orderRow.rows[0];

    const notificationChatId = order.manager_notification_chat_id != null
      ? Number(order.manager_notification_chat_id)
      : (config.orders.groupChatId ?? Number(config.managers.groupChatId));
    const allowedChatIds = new Set<number>([notificationChatId, ...getAllowedManagerChatIds()]);
    const chatIdMatch = allowedChatIds.has(Number(messageChatId));
    const isManagerPrivate = config.managers.telegramIds.some(
      (id) => Number(id) === Number(messageChatId)
    );
    if (!chatIdMatch && !isManagerPrivate) {
      await ctx.answerCbQuery('Действие недоступно');
      return;
    }

    if (order.status === ORDER_STATUSES.CANCELLED) {
      await ctx.answerCbQuery('Заказ уже отменён');
      return;
    }

    const createdAt = new Date(order.created_at).getTime();
    if (Date.now() - createdAt > TWO_HOURS_MS) {
      await ctx.answerCbQuery('Срок отмены истёк (2 ч)');
      try {
        await (ctx as any).editMessageReplyMarkup({ inline_keyboard: [] });
      } catch {
        // ignore
      }
      await db.query(
        `UPDATE orders SET manager_notification_message_id = NULL, manager_notification_chat_id = NULL WHERE id = $1`,
        [orderId]
      );
      return;
    }

    const manager = ctx.from;
    const managerLabel = manager?.username ? `@${manager.username}` : manager?.first_name || 'менеджер';

    await db.query(
      `UPDATE orders SET status = $1, updated_at = NOW(),
       manager_notification_message_id = NULL, manager_notification_chat_id = NULL
       WHERE id = $2`,
      [ORDER_STATUSES.CANCELLED, orderId]
    );
    await db.query(
      `INSERT INTO order_status_history (order_id, status, comment) VALUES ($1, $2, $3)`,
      [orderId, ORDER_STATUSES.CANCELLED, `Отменён менеджером ${managerLabel} (${manager?.id || 'unknown'})`]
    );

    const bonusUsed = Number(order.bonus_used || 0);
    const bonusAccrued = Number(order.bonus_accrued || 0);
    if (order.user_id) {
      await refundOrderBonusesIfSpent(db, {
        userId: Number(order.user_id),
        orderId,
        bonusUsed,
      });
    }
    if (bonusAccrued > 0 && order.user_id) {
      await db.query(
        `UPDATE users SET bonus_balance = bonus_balance - $1, updated_at = NOW() WHERE id = $2 AND bonus_balance >= $1`,
        [bonusAccrued, order.user_id]
      );
      await db.query(
        `INSERT INTO bonus_history (user_id, order_id, type, amount, description) VALUES ($1, $2, 'cancelled', $3, $4)`,
        [order.user_id, orderId, bonusAccrued, 'ORDER_CASHBACK_REVERSED']
      );
      await db.query(`UPDATE orders SET bonus_accrued = 0 WHERE id = $1`, [orderId]);
    }
    if ((bonusUsed > 0 || bonusAccrued > 0) && order.user_id) {
      // bonuses synced locally
    }

    const userRow = await db.query(`SELECT telegram_id FROM users WHERE id = $1`, [order.user_id]);
    if (userRow.rows[0]?.telegram_id) {
      try {
        await ctx.telegram.sendMessage(
          Number(userRow.rows[0].telegram_id),
          `Заказ #${order.order_number} отменён менеджером. Если у вас есть вопросы, свяжитесь с нами.`
        );
      } catch (e) {
        logger.warn('Failed to notify user about manager cancel', { orderId, error: e });
      }
    }

    await ctx.answerCbQuery('Заказ отменён');
    try {
      const orig = (ctx.callbackQuery as any).message;
      const newText = (orig?.text || orig?.caption || '') + `\n\n❌ Отменён менеджером ${managerLabel}`;
      const noKeyboard = { reply_markup: { inline_keyboard: [] as any[] } };
      if (orig?.photo?.length) {
        await ctx.editMessageCaption(newText, noKeyboard);
      } else {
        await ctx.editMessageText(newText, noKeyboard);
      }
    } catch (editErr) {
      logger.warn('Failed to edit message after manager cancel', { orderId, error: editErr });
    }
    return;
  }

  const confirmPrefix = 'payment_confirm:';
  const rejectPrefix = 'payment_reject:';

  if (!callbackData.startsWith(confirmPrefix) && !callbackData.startsWith(rejectPrefix)) {
    // Если это не наш callback, просто отвечаем и выходим
    logger.debug('Unknown callback prefix', { callbackData });
    await ctx.answerCbQuery('Неизвестная команда');
    return;
  }

  logger.info('Processing payment callback', { 
    callbackData, 
    action: callbackData.startsWith(confirmPrefix) ? 'confirm' : 'reject',
    from: ctx.from?.id,
    username: ctx.from?.username,
    messageId: (ctx.callbackQuery as any)?.message?.message_id,
    chatId: (ctx.callbackQuery as any)?.message?.chat?.id
  });

  const action = callbackData.startsWith(confirmPrefix) ? 'confirm' : 'reject';
  const orderId = parseInt(callbackData.replace(confirmPrefix, '').replace(rejectPrefix, ''), 10);
  if (Number.isNaN(orderId)) {
    logger.warn('Invalid order ID in callback', { callbackData, orderId });
    await ctx.answerCbQuery('Некорректный заказ');
    return;
  }

  // Проверяем, что callback пришел из группы менеджеров
  // Разрешаем нажимать кнопку любому участнику группы
  const messageChatId = (ctx.callbackQuery as any)?.message?.chat?.id;
  const allowedManagerChatIds = new Set<number>(getAllowedManagerChatIds());
  
  logger.info('Checking manager group access', {
    messageChatId,
    allowedManagerChatIds: [...allowedManagerChatIds],
    isGroup: messageChatId < 0, // Группы имеют отрицательный chat_id
    matches: allowedManagerChatIds.has(Number(messageChatId)),
  });

  // Если callback не из группы менеджеров, отклоняем
  if (!messageChatId || !allowedManagerChatIds.has(Number(messageChatId))) {
    logger.warn('Callback not from manager group', {
      messageChatId,
      allowedManagerChatIds: [...allowedManagerChatIds],
      fromId: ctx.from?.id,
      username: ctx.from?.username,
    });
    await ctx.answerCbQuery('Эта кнопка доступна только в группе менеджеров');
    return;
  }

  // SECURITY: when MANAGER_TELEGRAM_IDS is set, only listed managers can confirm/reject payment; who pressed is stored in DB.
  const managerIds = config.managers.telegramIds || [];
  if (managerIds.length > 0) {
    const fromId = ctx.from?.id;
    const allowed = fromId != null && managerIds.includes(String(fromId));
    if (!allowed) {
      logger.warn('Payment callback from non-listed manager', { fromId, username: ctx.from?.username, orderId });
      await ctx.answerCbQuery('Только назначенные менеджеры могут подтверждать оплату');
      return;
    }
  }

  logger.info('Callback from manager group confirmed', {
    chatId: messageChatId,
    fromId: ctx.from?.id,
    username: ctx.from?.username,
    orderId,
  });

  const manager = ctx.from;
  const managerLabel = manager?.username ? `@${manager.username}` : manager?.first_name || 'менеджер';
  const actionTime = new Date();

  try {
    // Сначала проверяем текущий статус заказа
    const currentStatusResult = await db.query(
      `SELECT payment_status, status, order_number FROM orders WHERE id = $1`,
      [orderId]
    );
    
    if (!currentStatusResult.rows.length) {
      logger.warn('Order not found', { orderId });
      await ctx.answerCbQuery('Заказ не найден');
      return;
    }

    const currentStatus = currentStatusResult.rows[0];
    const currentPaymentStatus = String(currentStatus.payment_status || '');

    // Idempotency: already in final state for this action — return success
    if (action === 'confirm' && currentPaymentStatus === PAYMENT_STATUSES.CONFIRMED) {
      await ctx.answerCbQuery('Оплата уже подтверждена');
      return;
    }
    if (action === 'reject' && currentPaymentStatus === PAYMENT_STATUSES.REJECTED) {
      await ctx.answerCbQuery('Оплата уже отклонена');
      return;
    }

    // Payment status safety: only allow pending_confirmation → confirmed | rejected
    if (currentPaymentStatus !== PAYMENT_STATUSES.PENDING_CONFIRMATION) {
      logger.warn('Invalid payment status transition attempted', {
        orderId,
        action,
        currentPaymentStatus,
        allowedFrom: PAYMENT_STATUSES.PENDING_CONFIRMATION,
      });
      await ctx.answerCbQuery('Недопустимый переход статуса оплаты');
      return;
    }

    // Обновляем заказ напрямую БЕЗ проверки статуса в WHERE
    // Это гарантирует, что кнопка работает в любом случае, пока заказ не в финальном статусе
    // Кнопка должна работать независимо от действий клиента
    let updateQuery: string;
    let queryParams: any[];

    if (action === 'confirm') {
      updateQuery = `
        UPDATE orders
        SET payment_status = $1,
            status = $2,
            payment_confirmed_by = $3,
            payment_confirmed_at = NOW(),
            updated_at = NOW()
        WHERE id = $4
        RETURNING id, order_number, total, created_at, user_id
      `;
      queryParams = [
        PAYMENT_STATUSES.CONFIRMED,
        ORDER_STATUSES.CONFIRMED,
        manager?.id || null,
        orderId,
      ];
    } else {
      updateQuery = `
        UPDATE orders
        SET payment_status = $1,
            status = $2,
            payment_rejected_by = $3,
            payment_rejected_at = NOW(),
            updated_at = NOW()
        WHERE id = $4
        RETURNING id, order_number, total, created_at, user_id
      `;
      queryParams = [
        PAYMENT_STATUSES.REJECTED,
        ORDER_STATUSES.CANCELLED,
        manager?.id || null,
        orderId,
      ];
    }

    logger.info('Executing update query', { orderId, action, queryParams: queryParams.map((p, i) => i === 2 ? '***' : p) });
    
    const updateResult = await db.query(updateQuery, queryParams);
    const updatedOrder = updateResult.rows[0];

    if (!updatedOrder) {
      logger.error('Failed to update order - no rows returned', { 
        orderId, 
        action, 
        rowCount: updateResult.rowCount,
        query: updateQuery.substring(0, 100)
      });
      
      // Проверяем еще раз статус заказа
      const recheckResult = await db.query(
        `SELECT payment_status, status FROM orders WHERE id = $1`,
        [orderId]
      );
      
      if (recheckResult.rows.length) {
        const currentStatus = recheckResult.rows[0];
        logger.info('Recheck order status', { orderId, currentPaymentStatus: currentStatus.payment_status, currentStatus: currentStatus.status });
        
        if (action === 'confirm' && currentStatus.payment_status === PAYMENT_STATUSES.CONFIRMED) {
          await ctx.answerCbQuery('Оплата уже подтверждена');
          return;
        }
        if (action === 'reject' && currentStatus.payment_status === PAYMENT_STATUSES.REJECTED) {
          await ctx.answerCbQuery('Оплата уже отклонена');
          return;
        }
      } else {
        logger.error('Order not found during recheck', { orderId });
      }
      
      await ctx.answerCbQuery('Не удалось обновить статус заказа');
      return;
    }

    logger.info('Order updated successfully', { orderId, action, updatedOrderId: updatedOrder.id });

    // Общий блок обработки после успешного обновления (работает для обычного и принудительного)

    const orderDetailsResult = await db.query(
      `SELECT o.order_number,
              o.subtotal,
              o.total,
              o.bonus_used,
              o.bonus_accrued,
              o.created_at,
              u.id AS user_id,
              u.telegram_id
       FROM orders o
       INNER JOIN users u ON o.user_id = u.id
       WHERE o.id = $1`,
      [orderId]
    );

    if (orderDetailsResult.rows.length) {
      const orderDetails = orderDetailsResult.rows[0];
      const userId = Number(orderDetails.user_id || 0);
      const telegramId = Number(orderDetails.telegram_id || 0);
      const bonusUsed = Number(orderDetails.bonus_used || 0);
      const bonusAccruedExisting = Number(orderDetails.bonus_accrued || 0);

      let bonusAccrued = 0;
      try {
        if (action === 'confirm' && userId && bonusUsed > 0) {
          try {
            await spendOrderBonusesIfNeeded(db, {
              userId,
              orderId,
              bonusUsed,
            });
          } catch (bonusSpendError) {
            await db.query(
              `UPDATE orders
               SET payment_status = $1,
                   status = $2,
                   payment_confirmed_by = NULL,
                   payment_confirmed_at = NULL,
                   updated_at = NOW()
               WHERE id = $3`,
              [PAYMENT_STATUSES.PENDING_CONFIRMATION, ORDER_STATUSES.PENDING, orderId]
            );
            await ctx.answerCbQuery(
              bonusSpendError instanceof Error
                ? bonusSpendError.message.slice(0, 180)
                : 'Не удалось списать бонусы'
            );
            return;
          }
        }

        // Начисляем кэшбэк только при подтверждении оплаты (confirm). При списании бонусов кэшбэк не начисляется (либо копить, либо тратить).
        if (action === 'confirm' && userId && telegramId && bonusAccruedExisting <= 0 && bonusUsed === 0) {
          const loyalty = await getLoyaltyInfoByTelegramId(telegramId);
          const percent = Number(loyalty.cashbackPercent || 0);
          const paidTotal = Number(orderDetails.total || 0);
          bonusAccrued = Math.max(0, Math.floor((paidTotal * percent) / 100));
          if (bonusAccrued > 0) {
            await db.query(
              `UPDATE users
               SET bonus_balance = bonus_balance + $1,
                   updated_at = NOW()
               WHERE id = $2`,
              [bonusAccrued, userId]
            );
            await db.query(`UPDATE orders SET bonus_accrued = $1 WHERE id = $2`, [bonusAccrued, orderId]);
            await db.query(
              `INSERT INTO bonus_history (user_id, order_id, type, amount, description)
               VALUES ($1, $2, 'accrued', $3, $4)`,
              [userId, orderId, bonusAccrued, 'ORDER_CASHBACK']
            );
            // bonuses synced locally
          }
        }

        // При отмене/неоплате: возвращаем потраченные бонусы (bonus_used) и отменяем ранее начисленный кэшбэк (bonus_accrued), не начисляя новый.
        if (action === 'reject' && userId && telegramId) {
          await refundOrderBonusesIfSpent(db, {
            userId,
            orderId,
            bonusUsed,
          });
          if (bonusAccruedExisting > 0) {
            await db.query(
              `UPDATE users
               SET bonus_balance = bonus_balance - $1,
                   updated_at = NOW()
               WHERE id = $2 AND bonus_balance >= $1`,
              [bonusAccruedExisting, userId]
            );
            await db.query(
              `INSERT INTO bonus_history (user_id, order_id, type, amount, description)
               VALUES ($1, $2, 'cancelled', $3, $4)`,
              [userId, orderId, bonusAccruedExisting, 'ORDER_CASHBACK_REVERSED']
            );
            await db.query(`UPDATE orders SET bonus_accrued = 0 WHERE id = $1`, [orderId]);
          }
          if (bonusUsed > 0 || bonusAccruedExisting > 0) {
            // bonuses synced locally
          }
        }
      } catch (bonusError) {
        logger.warn('Bonus processing failed', {
          orderId,
          action,
          error: bonusError instanceof Error ? bonusError.message : String(bonusError),
        });
      }

      await db.query(
        `INSERT INTO order_status_history (order_id, status, comment)
         VALUES ($1, $2, $3)`,
        [
          orderId,
          action === 'confirm' ? ORDER_STATUSES.CONFIRMED : ORDER_STATUSES.CANCELLED,
          `Оплата ${action === 'confirm' ? 'подтверждена' : 'не прошла'} менеджером ${managerLabel} (${manager?.id || 'unknown'})`,
        ]
      );

      const itemsResult = await db.query(
        `SELECT product_name, product_price, quantity, total
         FROM order_items
         WHERE order_id = $1`,
        [orderId]
      );
      const itemsText = itemsResult.rows
        .map(
          (item) =>
            `• ${item.product_name} × ${item.quantity} = ${Number(item.total).toFixed(2)} ₽`
        )
        .join('\n');

      const createdAt = new Date(orderDetails.created_at);
      const formattedTime = createdAt.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });

      let rejectExtra = '';
      if (action === 'reject') {
        try {
          const { topicOpened } = await openPaymentRejectedTopic(
            ctx.telegram,
            Number(orderDetails.telegram_id),
            orderDetails.order_number
          );
          if (topicOpened) {
            rejectExtra = '\n\nОткрыта тема в поддержке. Напишите в чат бота — менеджер ответит там же.';
          }
        } catch (err) {
          logger.warn('Failed to open payment-rejected support topic', {
            orderId,
            telegramId: orderDetails.telegram_id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      const message =
        `${action === 'confirm' ? '✅ Оплата подтверждена!' : '❌ Оплата не прошла.'}\n\n` +
        `📦 Заказ #${orderDetails.order_number}\n` +
        `🧾 Состав заказа:\n${itemsText}\n\n` +
        `💰 Сумма: ${Number(orderDetails.total).toFixed(2)} ₽\n` +
        (bonusUsed > 0 ? `🎁 Списано бонусами: ${Number(bonusUsed).toFixed(0)} ₽\n` : '') +
        (action === 'confirm' && bonusAccrued > 0 ? `✨ Начислено бонусов: ${Number(bonusAccrued).toFixed(0)} ₽\n` : '') +
        `🕒 Время оформления: ${formattedTime}\n` +
        (action === 'confirm'
          ? '\nОплата завершена, чек сформирован. Спасибо за заказ!'
          : `\nСоздана тема в поддержке с сообщением «Оплата не прошла».${rejectExtra}`);

      await ctx.telegram.sendMessage(Number(orderDetails.telegram_id), message);
    }

    // Подтверждение оплаты в общую группу не отправляем — только в тему клиента (сообщение там уже редактируется)

    // ВАЖНО: Сначала отвечаем на callback query, потом редактируем сообщение
    // Telegram требует ответа на callback query в течение нескольких секунд
    const answerText = action === 'confirm' ? 'Оплата подтверждена' : 'Отмечено как не оплачено';
    await ctx.answerCbQuery(answerText);
    logger.info(`Payment ${action === 'confirm' ? 'confirmed' : 'rejected'} for order ${orderId} by manager ${manager?.id}`);

    // После ответа на callback query редактируем сообщение
    if ('message' in (ctx.callbackQuery as any)) {
      const originalMessage = (ctx.callbackQuery as any).message;
      const originalText = originalMessage?.text || originalMessage?.caption || '';
      const updatedText =
        `${originalText}\n\n` +
        `${action === 'confirm' ? '✅ Оплата подтверждена' : '❌ Оплата не прошла'}\n` +
        `Менеджер: ${managerLabel}\n` +
        `Время: ${actionTime.toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })}`;
      try {
        // Если это сообщение с фото (чек), обновляем caption
        if (originalMessage.photo && originalMessage.photo.length > 0) {
          await ctx.editMessageCaption(updatedText, { reply_markup: { inline_keyboard: [] } });
          logger.info('Message caption updated', { messageId: originalMessage?.message_id, orderId });
        } else {
          // Обычное текстовое сообщение
          await ctx.editMessageText(updatedText, { reply_markup: { inline_keyboard: [] } });
          logger.info('Message text updated', { messageId: originalMessage?.message_id, orderId });
        }
      } catch (error) {
        logger.warn('Failed to edit manager message', { 
          error, 
          messageId: originalMessage?.message_id,
          chatId: originalMessage?.chat?.id,
          hasPhoto: !!originalMessage?.photo,
          errorMessage: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined
        });
        // Не прерываем выполнение, если не удалось отредактировать сообщение
        // Главное - callback query уже отвечен
      }
    }
  } catch (error) {
    logger.error('Failed to handle payment callback', {
      error,
      callbackData,
      orderId,
      action,
      managerId: manager?.id,
      stack: error instanceof Error ? error.stack : undefined,
    });
    
    // ВАЖНО: Всегда отвечаем на callback query, даже при ошибке
    try {
      await ctx.answerCbQuery('Не удалось обновить статус. Попробуйте позже.');
    } catch (answerError) {
      logger.error('Failed to answer callback query', answerError);
      // Если не удалось ответить через answerCbQuery, пробуем через editMessageText
      try {
        if ('message' in (ctx.callbackQuery as any)) {
          const originalMessage = (ctx.callbackQuery as any).message;
          if (originalMessage) {
            await ctx.telegram.sendMessage(
              originalMessage.chat.id,
              '❌ Произошла ошибка при обработке. Попробуйте позже.'
            );
          }
        }
      } catch (sendError) {
        logger.error('Failed to send error message', sendError);
      }
    }
  }
}
