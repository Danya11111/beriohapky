import { Context } from 'telegraf';
import { config } from '../../config';
import { db } from '../../database/connection';
import { logger } from '../../utils/logger';
import { getMenuState, buildReplyMenuKeyboard } from '../menu/menu.builder';
import { buildRulesWebAppUrl, getWebAppBaseUrl } from '../../utils/telegram-links';

async function syncChatMenuButtonForUser(ctx: Context): Promise<void> {
  const webappUrl = getWebAppBaseUrl(config.telegram.webappUrl || '');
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

/** Показать Reply-клавиатуру главного меню (Мои бонусы, Мои заказы, Поддержка, Профиль). */
export async function showMainMenuKeyboard(ctx: Context, userId: number): Promise<void> {
  const webappUrl = getWebAppBaseUrl(config.telegram.webappUrl || '');
  const state = await getMenuState(userId);
  const keyboard = buildReplyMenuKeyboard(state, webappUrl);
  await ctx.reply('Главное меню', {
    reply_markup: {
      keyboard: keyboard as any,
      resize_keyboard: true,
    },
  });
}

export async function handleMenu(ctx: Context): Promise<void> {
  const userId = ctx.from?.id;
  if (!userId) return;

  try {
    await syncChatMenuButtonForUser(ctx);
    let privacyAccepted = false;
    try {
      const row = await db.query(
        'SELECT privacy_policy_accepted_at FROM users WHERE telegram_id = $1',
        [userId]
      );
      privacyAccepted = row.rows[0]?.privacy_policy_accepted_at != null;
    } catch (dbErr) {
      logger.error('handleMenu: DB query failed', {
        code: dbErr instanceof Error ? (dbErr as NodeJS.ErrnoException).code : undefined,
        message: dbErr instanceof Error ? dbErr.message : String(dbErr),
      });
      await ctx.reply('⚠️ Произошла ошибка при открытии меню. Попробуйте позже.');
      return;
    }

    if (!privacyAccepted) {
      const rulesUrl = buildRulesWebAppUrl(config.telegram.webappUrl);
      await ctx.reply(
        'Чтобы пользоваться ботом, нужно согласиться с политикой конфиденциальности.',
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: '📄 Правила', web_app: { url: rulesUrl } }],
              [{ text: '✅ Согласен', callback_data: 'privacy_accept' }],
            ],
          },
        }
      );
      return;
    }

    const webappUrl = (config.telegram.webappUrl || '').replace(/\/$/, '');
    const isHttps = webappUrl.startsWith('https://');
    const isLocalhost = webappUrl.includes('localhost') || webappUrl.includes('127.0.0.1');

    await showMainMenuKeyboard(ctx, userId);
  } catch (error) {
    logger.error('handleMenu: unexpected error', {
      message: error instanceof Error ? error.message : String(error),
    });
    try {
      await ctx.reply('⚠️ Произошла ошибка при открытии меню. Попробуйте позже.');
    } catch {
      // reply can fail if chat unavailable
    }
  }
}
