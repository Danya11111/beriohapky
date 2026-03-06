import type { Context } from 'telegraf';
import { config } from '../../config';
import { logger } from '../../utils/logger';
import {
  clearSupportPending,
  clearSupportSession,
  closeTicket,
  ensurePersistentTicketByThreadId,
  getOpenTicketByTelegramId,
  getSupportGroupChatId,
  getSupportPending,
  getSupportSession,
  markTicketClientMessage,
  markTicketManagerResponse,
  reopenTicketForConversation,
  resolveSupportGroupChatIdForTelegramId,
  sendToSupportLog,
  setSupportSessionActive,
  startSupport,
} from '../support/support.service';
import { buildTelegramPrivatePostLink, buildTopicLinkCallbackData } from '../../utils/telegram-topic-link';

function formatManagerLabel(manager: { id: number; username?: string; first_name?: string }): string {
  if (manager.username) return `@${manager.username}`;
  if (manager.first_name) return manager.first_name;
  return `id:${manager.id}`;
}

function formatClientLabel(client: { telegramId: number; telegramUsername: string | null; customerName: string | null }): string {
  const name = (client.customerName || '').trim() || null;
  const username = client.telegramUsername ? `@${client.telegramUsername}` : null;
  if (name && username) return `${name} (${username})`;
  if (name) return name;
  if (username) return username;
  return `id:${client.telegramId}`;
}

const CLIENT_MANAGER_LABEL_HTML = '<b>Менеджер Бери Охапку</b>';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isCommandText(text: string | undefined): boolean {
  if (!text) return false;
  return text.trim().startsWith('/');
}

/** Тексты кнопок Reply-меню: не отправлять в поддержку, а передать в message.handler */
const REPLY_MENU_BUTTON_TEXTS = new Set([
  'СТАРТ', 'Старт', 'старт',
  '🎁 Мои бонусы',
  '💬 Поддержка', '💬 Поддержка (активна)', 'Поддержка',
  '📦 Мои заказы',
  '👤 Профиль',
]);

function isReplyMenuButton(text: string | undefined): boolean {
  if (!text || typeof text !== 'string') return false;
  return REPLY_MENU_BUTTON_TEXTS.has(text.trim());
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

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const totalSec = Math.floor(ms / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);
  if (hrs > 0) return `${hrs}ч ${min}м ${sec}с`;
  if (min > 0) return `${min}м ${sec}с`;
  return `${sec}с`;
}

function parseDbDate(value: string | null): Date | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

async function sendMessageSafe(ctx: Context, chatId: number, text: string, extra?: any): Promise<number | null> {
  try {
    const sent = await (ctx.telegram as any).callApi('sendMessage', {
      chat_id: chatId,
      text,
      ...(extra || {}),
    });
    return typeof sent?.message_id === 'number' ? sent.message_id : null;
  } catch (error) {
    logger.error('Failed to send message', {
      chatId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return null;
}

async function copyMessageSafe(
  ctx: Context,
  toChatId: number,
  fromChatId: number,
  messageId: number,
  extra?: any
): Promise<number | null> {
  try {
    const sent = await (ctx.telegram as any).callApi('copyMessage', {
      chat_id: toChatId,
      from_chat_id: fromChatId,
      message_id: messageId,
      ...(extra || {}),
    });
    return typeof sent?.message_id === 'number' ? sent.message_id : null;
  } catch (error) {
    logger.error('Failed to copy message', {
      toChatId,
      fromChatId,
      messageId,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return null;
}

async function notifyFallbackSupport(
  ctx: Context,
  user: { id: number; username?: string; first_name?: string; last_name?: string },
  message: any
): Promise<void> {
  const supportGroupChatId =
    (await resolveSupportGroupChatIdForTelegramId(user.id)) ?? getSupportGroupChatId();
  const clientLabel = formatClientLabel({
    telegramId: user.id,
    telegramUsername: user.username || null,
    customerName: [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || null,
  });
  const text = typeof message?.text === 'string' ? message.text : '';

  if (supportGroupChatId) {
    const header = `🆘 Поддержка (fallback)\nКлиент: ${clientLabel} (id: ${user.id})`;
    if (text) {
      await sendMessageSafe(ctx, supportGroupChatId, `${header}\n\n${text}`);
    } else {
      await sendMessageSafe(ctx, supportGroupChatId, header);
      if (typeof message?.message_id === 'number') {
        await copyMessageSafe(ctx, supportGroupChatId, user.id, message.message_id);
      }
    }
  }

  for (const managerId of config.managers.telegramIds || []) {
    const numericId = Number(managerId);
    if (!Number.isFinite(numericId)) continue;
    const dmHeader = `🆘 Поддержка от клиента ${clientLabel}`;
    if (text) {
      await sendMessageSafe(ctx, numericId, `${dmHeader}\n\n${text}`);
    } else {
      await sendMessageSafe(ctx, numericId, dmHeader);
    }
  }
}

export async function handleSupportRouting(ctx: Context, next: () => Promise<void>): Promise<void> {
  const message: any = ctx.message as any;
  if (!message) {
    return next();
  }

  // Let WebApp handler process first
  if (message?.web_app || message?.web_app_data) {
    return next();
  }

  // Managers -> client (messages inside support supergroup topics)
  if ((ctx.chat?.type === 'supergroup' || ctx.chat?.type === 'group') && typeof ctx.chat?.id === 'number') {
    const threadId = message.message_thread_id;
    if (!threadId) {
      return next();
    }

    const managerChatId = Number(ctx.chat.id);
    const ticket = await ensurePersistentTicketByThreadId(managerChatId, threadId);
    if (!ticket) {
      return next();
    }

    // Ignore bot messages to prevent loops
    if (ctx.from?.is_bot) {
      return;
    }

    const manager = ctx.from;
    if (!manager) {
      return;
    }

    // Close ticket command (in topic)
    const text: string | undefined = message.text;
    if (text && text.trim().toLowerCase().startsWith('/close')) {
      await closeTicket(ctx, ticket, { id: manager.id, username: manager.username || null });

      const managerLabel = formatManagerLabel(manager);
      const clientLabel = formatClientLabel(ticket);
      const closedAt = formatSupportDateTime(new Date());

      await sendToSupportLog(
        ctx,
        `✅ Поддержка закрыта\n` +
          `Клиент: ${clientLabel}\n` +
          `Менеджер: ${managerLabel}\n` +
          `Время: ${closedAt}`
      );
      return;
    }

    const managerLabel = formatManagerLabel(manager);
    const clientLabel = formatClientLabel(ticket);

    await reopenTicketForConversation(ticket.id);
    await clearSupportPending(ticket.telegramId);
    await setSupportSessionActive(ticket.telegramId, ticket.id);

    const responseAt = new Date((message.date ? Number(message.date) : Math.floor(Date.now() / 1000)) * 1000);
    const responseMeta = await markTicketManagerResponse(ticket.id, { id: manager.id, username: manager.username || null }, responseAt);
    if (responseMeta.isFirstManagerResponse) {
      const clientAtDate = parseDbDate(responseMeta.firstClientMessageAt);
      const clientAtText = clientAtDate ? formatSupportDateTime(clientAtDate) : '—';
      const responseAtText = formatSupportDateTime(responseAt);
      const reactionMs = clientAtDate ? responseAt.getTime() - clientAtDate.getTime() : NaN;

      await sendToSupportLog(
        ctx,
        `💬 Ответ в поддержке\n` +
          `Клиент: ${clientLabel}\n` +
          `Менеджер: ${managerLabel}\n` +
          `Клиент написал: ${clientAtText}\n` +
          `Менеджер ответил: ${responseAtText}\n` +
          `Время реакции: ${formatDurationMs(reactionMs)}`
      );
    }

    // Relay to client
    if (message.text) {
      await sendMessageSafe(ctx, ticket.telegramId, `${CLIENT_MANAGER_LABEL_HTML}\n${escapeHtml(message.text)}`, {
        parse_mode: 'HTML',
      });
    } else {
      // For media/other messages: send manager label, then copy message as bot (no forwards)
      await sendMessageSafe(ctx, ticket.telegramId, CLIENT_MANAGER_LABEL_HTML, { parse_mode: 'HTML' });
      await copyMessageSafe(ctx, ticket.telegramId, managerChatId, message.message_id);
    }

    return;
  }

  // Client -> managers (private chat, only when support session is active)
  if (ctx.chat?.type === 'private') {
    const user = ctx.from;
    if (!user) {
      return next();
    }

    // Do not hijack commands (/start, /menu, /support etc.)
    if (isCommandText(message.text)) {
      return next();
    }

    // Кнопки меню (Мои бонусы, Мои заказы, Профиль и т.д.) обрабатываем в message.handler, не в поддержке
    if (isReplyMenuButton(message.text)) {
      await clearSupportPending(user.id);
      return next();
    }

    const session = await getSupportSession(user.id);
    const pending = session ? null : await getSupportPending(user.id);
    if (!session && !pending) {
      return next();
    }

    // Create / reuse topic only on the first real client message after entering support mode
    if (!session && pending) {
      let started = false;
      try {
        await startSupport(ctx);
        started = true;
      } catch (error) {
        logger.error('Failed to create support ticket on first message', {
          error: error instanceof Error ? error.message : String(error),
          fromId: user.id,
        });
        await notifyFallbackSupport(ctx, user, message);
        await clearSupportPending(user.id);
        await ctx.reply('Ваш запрос отправлен менеджеру. Ответ придет в этот чат.');
        return;
      } finally {
        if (started) {
          await clearSupportPending(user.id);
        }
      }
    }

    let ticket = await getOpenTicketByTelegramId(user.id);
    if (!ticket && session) {
      try {
        ticket = await startSupport(ctx);
      } catch (error) {
        logger.error('Failed to resume support ticket from active session', {
          error: error instanceof Error ? error.message : String(error),
          fromId: user.id,
        });
      }
    }
    if (!ticket) {
      await clearSupportSession(user.id);
      await ctx.reply('Чат поддержки уже закрыт. Нажмите «Написать в поддержку» ещё раз.');
      return;
    }

    const clientLabel = formatClientLabel(ticket);
    const clientAt = new Date((message.date ? Number(message.date) : Math.floor(Date.now() / 1000)) * 1000);
    const clientMeta = await markTicketClientMessage(ticket.id, clientAt);

    // Text messages: send with prefix
    if (message.text) {
      const forwardedMessageId = await sendMessageSafe(ctx, ticket.groupChatId, `${clientLabel}:\n${message.text}`, {
        message_thread_id: ticket.threadId,
      });

      if (clientMeta.isFirstClientMessage) {
        const clientAtText = formatSupportDateTime(clientAt);
        const topicName = ticket.topicName || `thread:${ticket.threadId}`;
        const previewText = typeof message.text === 'string' ? message.text : '';
        const preview = previewText.trim() ? `\n\nСообщение:\n${previewText.slice(0, 500)}` : '';

        const url =
          forwardedMessageId != null
            ? buildTelegramPrivatePostLink(ticket.groupChatId, forwardedMessageId, ticket.threadId)
            : null;

        await sendToSupportLog(
          ctx,
          `🆘 Новый запрос в поддержку\n` +
            `Клиент: ${clientLabel} (id: ${ticket.telegramId})\n` +
            `Время: ${clientAtText}\n` +
            `Тема: ${topicName}${preview}`,
          url
            ? {
                reply_markup: {
                  inline_keyboard: [
                    [{ text: 'Перейти в чат с клиентом', url }],
                    [{ text: 'Если не открылось на телефоне', callback_data: buildTopicLinkCallbackData(ticket.threadId, forwardedMessageId) }],
                  ],
                },
              }
            : {
                reply_markup: {
                  inline_keyboard: [[{ text: 'Если не открылось на телефоне', callback_data: buildTopicLinkCallbackData(ticket.threadId, forwardedMessageId) }]],
                },
              }
        );
      }
      return;
    }

    // Media/other: copy into topic, with a caption prefix where supported
    const originalCaption: string | undefined = message.caption;
    const captionPrefix = `${clientLabel}`;
    const caption = originalCaption ? `${captionPrefix}\n${originalCaption}` : captionPrefix;

    const forwardedMessageId = await copyMessageSafe(ctx, ticket.groupChatId, user.id, message.message_id, {
      message_thread_id: ticket.threadId,
      caption,
    });

    if (clientMeta.isFirstClientMessage) {
      const clientAtText = formatSupportDateTime(clientAt);
      const topicName = ticket.topicName || `thread:${ticket.threadId}`;
      const previewText = typeof message.caption === 'string' ? message.caption : '';
      const preview = previewText.trim() ? `\n\nСообщение:\n${previewText.slice(0, 500)}` : '';

      const url =
        forwardedMessageId != null
          ? buildTelegramPrivatePostLink(ticket.groupChatId, forwardedMessageId, ticket.threadId)
          : null;

      await sendToSupportLog(
        ctx,
        `🆘 Новый запрос в поддержку\n` +
          `Клиент: ${clientLabel} (id: ${ticket.telegramId})\n` +
          `Время: ${clientAtText}\n` +
          `Тема: ${topicName}${preview}`,
        url
          ? {
              reply_markup: {
                inline_keyboard: [
                  [{ text: 'Перейти в чат с клиентом', url }],
                  [{ text: 'Если не открылось на телефоне', callback_data: buildTopicLinkCallbackData(ticket.threadId, forwardedMessageId) }],
                ],
              },
            }
          : {
              reply_markup: {
                inline_keyboard: [[{ text: 'Если не открылось на телефоне', callback_data: buildTopicLinkCallbackData(ticket.threadId, forwardedMessageId) }]],
              },
            }
      );
    }
    return;
  }

  return next();
}

