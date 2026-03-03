import { Telegraf } from 'telegraf';
import { handleStart } from './start';
import { handleHelp } from './help';
import { handleMenu } from './menu';
import { logger } from '../../utils/logger';
import { clearSupportSession, closeTicket, getOpenTicketByTelegramId, setSupportPending } from '../support/support.service';
import { customerData } from '../../config/customer-data';

export function setupCommands(bot: Telegraf): void {
  bot.command('start', async (ctx) => {
    logger.info('Command /start received');
    await handleStart(ctx);
  });
  bot.command('help', handleHelp);
  bot.command('menu', handleMenu);

  // Debug helper: print current chat id (and topic thread id if present).
  // Useful to fill MANAGER_GROUP_CHAT_ID for support supergroup.
  bot.command('chatid', async (ctx) => {
    const chatId = ctx.chat?.id ?? null;
    const fromId = ctx.from?.id ?? null;
    const threadIdRaw = (ctx.message as unknown as { message_thread_id?: unknown } | undefined)?.message_thread_id;
    const threadId = typeof threadIdRaw === 'number' ? threadIdRaw : null;

    const text =
      `chat_id: ${chatId ?? '—'}\n` + `thread_id: ${threadId ?? '—'}\n` + `from_user_id: ${fromId ?? '—'}`;

    // In forum supergroups, plain sendMessage without message_thread_id goes to "General" topic.
    // Send into the same topic if we have threadId so user can see the response.
    if (chatId !== null && threadId !== null) {
      await ctx.telegram.sendMessage(chatId, text, { message_thread_id: threadId });
      return;
    }
    if (chatId !== null) {
      await ctx.telegram.sendMessage(chatId, text);
      return;
    }
    await ctx.reply(text);
  });

  /**
   * Broadcast helpers:
   * - /broadcast_env — run inside the "Рассылка" topic to print .env snippet with BROADCAST_* ids
   * - /broadcast_topic [name] — creates a new forum topic for broadcasts and prints ids
   */
  bot.command('broadcast_env', async (ctx) => {
    const chatId = ctx.chat?.id ?? null;
    const threadIdRaw = (ctx.message as unknown as { message_thread_id?: unknown } | undefined)?.message_thread_id;
    const threadId = typeof threadIdRaw === 'number' ? threadIdRaw : null;

    const text =
      `Для .env:\n` +
      `BROADCAST_GROUP_CHAT_ID=${chatId ?? ''}\n` +
      `BROADCAST_THREAD_ID=${threadId ?? ''}\n` +
      `# (опционально) BROADCAST_PER_USER_DELAY_MS=35`;

    if (chatId !== null && threadId !== null) {
      await ctx.telegram.sendMessage(chatId, text, { message_thread_id: threadId });
      return;
    }
    if (chatId !== null) {
      await ctx.telegram.sendMessage(chatId, text);
      return;
    }
    await ctx.reply(text);
  });

  bot.command('broadcast_topic', async (ctx) => {
    const chatId = ctx.chat?.id ?? null;
    if (chatId == null || !Number.isFinite(Number(chatId))) {
      await ctx.reply('Не удалось определить chat_id.');
      return;
    }

    const rawText = (ctx.message as any)?.text as string | undefined;
    const name = rawText ? rawText.split(' ').slice(1).join(' ').trim() : '';
    const topicName = (name || 'Рассылка').slice(0, 128);

    try {
      const result = (await (ctx.telegram as any).callApi('createForumTopic', {
        chat_id: chatId,
        name: topicName,
      })) as { message_thread_id: number };
      const threadId = Number(result.message_thread_id);
      const text =
        `✅ Тема создана: «${topicName}»\n` +
        `chat_id: ${chatId}\n` +
        `thread_id: ${Number.isFinite(threadId) ? threadId : '—'}\n\n` +
        `Для .env:\n` +
        `BROADCAST_GROUP_CHAT_ID=${chatId}\n` +
        `BROADCAST_THREAD_ID=${Number.isFinite(threadId) ? threadId : ''}\n` +
        `# (опционально) BROADCAST_PER_USER_DELAY_MS=35`;

      if (Number.isFinite(threadId)) {
        await ctx.telegram.sendMessage(chatId, text, { message_thread_id: threadId });
      } else {
        await ctx.telegram.sendMessage(chatId, text);
      }
    } catch (error: any) {
      logger.warn('Failed to create broadcast forum topic', {
        errorMessage: error?.message,
        errorCode: error?.response?.error_code,
        errorDescription: error?.response?.description,
        chatId,
      });
      await ctx.reply(
        'Не удалось создать тему.\n' +
          'Проверьте, что это супергруппа с включёнными темами (Topics) и бот — админ с правом «Manage Topics».'
      );
    }
  });

  bot.command('support', async (ctx) => {
    try {
      if (ctx.from?.id) {
        await clearSupportSession(ctx.from.id);
        await setSupportPending(ctx.from.id);
      }
      await ctx.reply(customerData.botMessages.supportPrompt);
      await ctx.reply(customerData.botMessages.supportCallManager, {
        reply_markup: {
          inline_keyboard: [[{ text: 'Позвать менеджера 👩‍💻', callback_data: 'support_ask' }]],
        },
      });
    } catch (error) {
      logger.error('Failed to start support', {
        error: error instanceof Error ? error.message : String(error),
        fromId: ctx.from?.id,
      });
      await ctx.reply(
        'Не удалось открыть поддержку.\n' +
          'Проверьте, что менеджерская группа — это супергруппа с включёнными темами (Topics) и бот добавлен админом.'
      );
    }
  });

  // For clients: close current support ticket (in private chat)
  bot.command('close', async (ctx) => {
    if (ctx.chat?.type !== 'private') {
      // In group topics, /close is handled by support routing
      return;
    }
    const user = ctx.from;
    if (!user) return;

    const ticket = await getOpenTicketByTelegramId(user.id);
    if (!ticket) {
      return;
    }

    await closeTicket(ctx, ticket, undefined);
  });

  logger.info('Commands /start, /help, /menu, /chatid, /broadcast_env, /broadcast_topic, /support, /close registered');
}
