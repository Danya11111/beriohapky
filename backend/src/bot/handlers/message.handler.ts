import { Context } from 'telegraf';
import { config } from '../../config';
import { customerData } from '../../config/customer-data';
import { handleMenu } from '../commands/menu';
import { db } from '../../database/connection';
import { clearSupportSession, setSupportPending } from '../support/support.service';
import { logger } from '../../utils/logger';
import { buildOrdersWebAppUrl, buildProfileWebAppUrl, getWebAppBaseUrl } from '../../utils/telegram-links';

const formatMessage = (lines: string[], placeholders: Record<string, string>) =>
  lines
    .map((line) =>
      Object.keys(placeholders).reduce(
        (result, key) => result.replaceAll(`{${key}}`, placeholders[key]),
        line
      )
    )
    .join('\n');

export async function handleMessage(ctx: Context): Promise<void> {
  const message = (ctx.message as any)?.text;

  if (!message) {
    return;
  }

  // Текстовые сообщения в группах/темах не должны обрабатываться как меню клиента.
  if (ctx.chat?.type !== 'private') {
    return;
  }

  // Пропускаем команды (они обрабатываются отдельно через setupCommands)
  if (message.startsWith('/')) {
    return;
  }

  const user = ctx.from;
  if (!user) return;

  // Обработка кнопок Reply-меню
  switch (message) {
    case 'СТАРТ':
    case 'Старт':
    case 'старт': {
      const { handleStart } = await import('../commands/start');
      await handleStart(ctx);
      return;
    }

    case '🎁 Мои бонусы': {
      try {
        const row = await db.query<{ bonus_balance: string }>(
          'SELECT bonus_balance FROM users WHERE telegram_id = $1',
          [user.id]
        );
        const balance = Math.floor(Number(row.rows[0]?.bonus_balance ?? 0));
        const profileUrl = buildProfileWebAppUrl(config.telegram.webappUrl || '');
        const replyOpts =
          profileUrl && profileUrl.startsWith('http')
            ? {
                reply_markup: {
                  inline_keyboard: [[{ text: 'Посмотреть в профиле', web_app: { url: profileUrl } }]],
                },
              }
            : {};
        await ctx.reply(`У вас ${balance.toLocaleString('ru-RU')} бонусов.`, replyOpts);
      } catch (err) {
        logger.error('Мои бонусы: ошибка', { message: err instanceof Error ? err.message : String(err) });
        await ctx.reply('Не удалось загрузить баланс бонусов. Попробуйте позже.');
      }
      return;
    }

    case '💬 Поддержка':
    case '💬 Поддержка (активна)':
    case 'Поддержка': {
      try {
        await clearSupportSession(user.id);
        await setSupportPending(user.id);
        await ctx.reply(customerData.botMessages.supportPrompt);
        await ctx.reply(customerData.botMessages.supportCallManager, {
          reply_markup: {
            inline_keyboard: [[{ text: 'Позвать менеджера 👩‍💻', callback_data: 'support_ask' }]],
          },
        });
      } catch (err) {
        logger.error('Поддержка из меню: ошибка', { message: err instanceof Error ? err.message : String(err) });
        await ctx.reply('Не удалось. Попробуйте ещё раз.');
      }
      return;
    }

    case '📦 Мои заказы':
    case '👤 Профиль':
      // Кнопки с web_app не приходят текстом; сюда попадаем только если mini app не настроен
      {
        const base = getWebAppBaseUrl(config.telegram.webappUrl || '');
        const url = message.includes('заказ') ? buildOrdersWebAppUrl(base) : buildProfileWebAppUrl(base);
        if (base && url.startsWith('http')) {
          await ctx.reply('Откройте в мини-приложении:', {
            reply_markup: {
              inline_keyboard: [[{ text: message.includes('заказ') ? 'Мои заказы' : 'Профиль', web_app: { url } }]],
            },
          });
        } else {
          await ctx.reply('Мини-приложение будет доступно после настройки HTTPS.');
        }
      }
      return;

    default:
      // Для неизвестных сообщений проверяем, новый ли пользователь
      try {
        const userId = user.id.toString();
        const existingUser = await db.query(
          'SELECT id FROM users WHERE telegram_id = $1',
          [userId]
        );

        if (existingUser.rows.length === 0) {
          // Новый пользователь - показываем первое приветственное сообщение
          const channelUrl = (customerData.delivery as { channelUrl?: string }).channelUrl || customerData.contacts.social.telegram || 'https://t.me/flowerscheb';
          const firstMessage = formatMessage(customerData.botMessages.newUserIntro, {
            name: user.first_name || '',
            phone: customerData.contacts.phone,
            channelUrl,
          });

          await ctx.reply(firstMessage, {
            reply_markup: {
              keyboard: [
                [{ text: '/start' }],
              ],
              resize_keyboard: true,
            },
          });

          // Сохраняем пользователя
          await db.query(
            'INSERT INTO users (telegram_id, telegram_username, name, created_at) VALUES ($1, $2, $3, NOW()) ON CONFLICT (telegram_id) DO NOTHING',
            [userId, user.username || null, user.first_name || null]
          );
        } else {
          // Существующий пользователь - показываем меню
          await handleMenu(ctx);
        }
      } catch (error) {
        logger.error('Error in handleMessage', { userId: user?.id, error: error instanceof Error ? error.message : String(error) });
        await handleMenu(ctx);
      }
      break;
  }
}
