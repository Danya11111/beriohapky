import { Context } from 'telegraf';
import { config } from '../../config';
import { customerData } from '../../config/customer-data';
import { db } from '../../database/connection';
import { logger } from '../../utils/logger';
import { sendSupportMessageAndPinToUser } from '../support/support-pin';
import { showMainMenuKeyboard } from './menu';
import { clearSupportSession, setSupportPending } from '../support/support.service';

const START_MESSAGE_INTERVAL_MS = 4000;

const formatMessage = (lines: string[], placeholders: Record<string, string>) =>
  lines
    .map((line) =>
      Object.keys(placeholders).reduce(
        (result, key) => result.replaceAll(`{${key}}`, placeholders[key]),
        line
      )
    )
    .join('\n');

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function syncChatMenuButtonForUser(ctx: Context): Promise<void> {
  const webappUrl = (config.telegram.webappUrl || '').replace(/\/$/, '');
  const chatId = ctx.chat?.id;
  if (!webappUrl || !chatId || !webappUrl.startsWith('https://')) return;
  try {
    await (ctx.telegram as any).callApi('setChatMenuButton', {
      chat_id: chatId,
      menu_button: {
        type: 'web_app',
        text: 'Каталог',
        web_app: { url: webappUrl },
      },
    });
  } catch {
    // Non-critical: bot continues to work even if Telegram refuses this call.
  }
}

/** Отправляет приветствие с кнопками каталога и профиля (после согласия с политикой). */
async function sendWelcomeWithCatalog(ctx: Context, firstName: string): Promise<void> {
  const channelUrl = (customerData.delivery as { channelUrl?: string }).channelUrl || customerData.contacts.social.telegram || '';
  const welcomeMessage = formatMessage(customerData.botMessages.existingUserWelcome, {
    name: firstName,
    phone: customerData.contacts.phone,
    channelUrl: channelUrl || 'https://t.me/flowerscheb',
  });
  const isHttps = config.telegram.webappUrl.startsWith('https://');
  const isLocalhost = config.telegram.webappUrl.includes('localhost') || config.telegram.webappUrl.includes('127.0.0.1');
  const profileUrl = config.telegram.webappUrl.replace(/\/$/, '') + '/profile';
  if (isHttps || isLocalhost) {
    const inlineKeyboard = [
      [{ text: '🎁 Получить 500 бонусов', web_app: { url: profileUrl } }],
      ...(channelUrl ? [[{ text: '📢 Перейти в канал', url: channelUrl }]] : []),
    ];
    await ctx.reply(welcomeMessage, {
      reply_markup: { inline_keyboard: inlineKeyboard } as any,
    });
    const userId = ctx.from?.id;
    if (userId) {
      await wait(START_MESSAGE_INTERVAL_MS);
      await sendSupportMessageAndPinToUser(userId);
      await wait(START_MESSAGE_INTERVAL_MS);
      await showMainMenuKeyboard(ctx, userId);
    }
  } else {
    await ctx.reply(
      welcomeMessage + '\n\n⚠️ Каталог будет доступен после настройки HTTPS для Mini App.\nДля тестирования используйте команду /menu',
      {
        reply_markup: {
          keyboard: [[{ text: '/menu' }]],
          resize_keyboard: true,
        },
      }
    );
    const userId = ctx.from?.id;
    if (userId) {
      await wait(START_MESSAGE_INTERVAL_MS);
      await sendSupportMessageAndPinToUser(userId);
    }
  }
}

export async function handleStart(ctx: Context): Promise<void> {
  const user = ctx.from;
  if (!user) {
    logger.warn('handleStart: user is null');
    return;
  }

  const userId = user.id.toString();
  const firstName = user.first_name || 'друг';
  const rawText: string | undefined = (ctx.message as any)?.text;
  const startPayload = rawText
    ? rawText
        .split(' ')
        .slice(1)
        .join(' ')
        .trim()
    : '';

  logger.info(`handleStart called for user ${userId} (${firstName})`, {
    hasPayload: Boolean(startPayload),
    payload: startPayload ? startPayload.slice(0, 64) : undefined,
  });

  try {
    await syncChatMenuButtonForUser(ctx);
    let existingUser = await db.query(
      'SELECT id, privacy_policy_accepted_at FROM users WHERE telegram_id = $1',
      [userId]
    );

    if (existingUser.rows.length === 0) {
      const name = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || null;
      const sourceForNew = startPayload && !startPayload.toLowerCase().startsWith('support')
        ? startPayload.slice(0, 50).replace(/[^a-z0-9_-]/gi, '_').toLowerCase() || null
        : null;
      await db.query(
        `INSERT INTO users (telegram_id, telegram_username, name, source, updated_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (telegram_id) DO NOTHING`,
        [userId, user.username || null, name, sourceForNew]
      );
      existingUser = await db.query(
        'SELECT id, privacy_policy_accepted_at FROM users WHERE telegram_id = $1',
        [userId]
      );
    } else if (startPayload && !startPayload.toLowerCase().startsWith('support')) {
      const sourceVal = startPayload.slice(0, 50).replace(/[^a-z0-9_-]/gi, '_').toLowerCase();
      if (sourceVal) {
        await db.query(
          `UPDATE users SET source = $1, updated_at = NOW()
           WHERE telegram_id = $2 AND (source IS NULL OR source = 'telegram_bot')`,
          [sourceVal, userId]
        );
      }
    }

    const privacyAccepted = existingUser.rows[0]?.privacy_policy_accepted_at != null;

    if (!privacyAccepted) {
      const rulesUrl = config.telegram.webappUrl.replace(/\/$/, '') + '/rules';
      await ctx.reply(
        'Чтобы пользоваться ботом, нужно согласиться с политикой конфиденциальности.',
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: '📄 Правила', web_app: { url: rulesUrl } }],
              [{ text: '✅ Согласен', callback_data: 'privacy_accept' }],
            ],
          } as any,
        }
      );
      return;
    }

    // Deep-link support: https://t.me/<bot>?start=support
    // When user cleared chat history and opens Mini App, Telegram may show "Start" again.
    // We must handle /start support and immediately open support flow (no silent no-op).
    if (startPayload && startPayload.toLowerCase().startsWith('support')) {
      try {
        await clearSupportSession(user.id);
        await setSupportPending(user.id);
      } catch (e) {
        logger.warn('handleStart: failed to set support pending', {
          telegramId: user.id,
          error: e instanceof Error ? e.message : String(e),
        });
      }
      await ctx.reply(customerData.botMessages.supportPrompt);
      await wait(START_MESSAGE_INTERVAL_MS);
      // Always (re)send & pin the "call manager" message so the user sees the button even after clearing chat.
      await sendSupportMessageAndPinToUser(user.id);
      return;
    }

    logger.info(`Sending welcome message to user ${userId}`);
    await sendWelcomeWithCatalog(ctx, firstName);
  } catch (error) {
    logger.error('Error in handleStart:', error);
    try {
      await sendWelcomeWithCatalog(ctx, firstName);
    } catch (replyError) {
      logger.error('Error sending reply:', replyError);
      try {
        await ctx.reply(formatMessage(customerData.botMessages.existingUserWelcome, {
          name: firstName,
          phone: customerData.contacts.phone,
          channelUrl: (customerData.delivery as { channelUrl?: string }).channelUrl || customerData.contacts.social.telegram || 'https://t.me/flowerscheb',
        }));
      } catch (e) {
        logger.error('Error sending fallback message:', e);
      }
    }
  }
}

export { sendWelcomeWithCatalog };
