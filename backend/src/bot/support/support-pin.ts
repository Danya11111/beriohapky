import { getBot } from '../bot';
import { config } from '../../config';
import { customerData } from '../../config/customer-data';
import { logger } from '../../utils/logger';
import { db } from '../../database/connection';

const GENERAL_TOPIC_THREAD_ID = 1;

/**
 * Отправляет клиенту сообщение про поддержку с кнопкой «Позвать менеджера» и закрепляет его в чате клиента.
 * Вызывается после согласия с правилами (и приветственного сообщения).
 *
 * Важно: пользователь может «очистить историю» чата с ботом — тогда закреп исчезает,
 * но запись в БД остаётся. Поэтому здесь нельзя делать one-shot по support_message_pinned_at:
 * сообщение должно уметь отправляться и закрепляться повторно (например, на каждый /start).
 */
export async function sendSupportMessageAndPinToUser(telegramId: number): Promise<boolean> {
  try {
    const bot = getBot();
    const text = customerData.botMessages.supportCallManager;
    const reply_markup = {
      inline_keyboard: [[{ text: 'Позвать менеджера 👩‍💻', callback_data: 'support_ask' }]],
    };
    const sent = await bot.telegram.sendMessage(telegramId, text, { reply_markup });
    try {
      // Pin is nice-to-have. In some clients/scenarios it may fail; do not break the flow or spam user later.
      await bot.telegram.pinChatMessage(telegramId, sent.message_id);
    } catch (pinErr) {
      logger.warn('Support message pin failed; keeping message unpinned', {
        telegramId,
        error: pinErr instanceof Error ? pinErr.message : String(pinErr),
      });
    }
    await db.query(
      `UPDATE users SET support_message_pinned_at = NOW(), updated_at = NOW() WHERE telegram_id = $1`,
      [telegramId]
    );
    logger.info('Support message sent and pinned for user', { telegramId });
    return true;
  } catch (err) {
    logger.warn('Support message pin for user failed', {
      telegramId,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

/**
 * Отправляет в группу поддержки (топик General) сообщение «Позвать менеджера» и закрепляет его.
 * Ранее вызывалось при старте; сейчас сообщение с кнопкой отправляется и крепится у клиента после согласия с правилами.
 */
export async function sendAndPinSupportMessage(): Promise<void> {
  const chatId = config.support.groupChatId ?? null;
  if (!chatId || !Number.isFinite(Number(chatId))) {
    return;
  }

  try {
    const bot = getBot();
    const text = customerData.botMessages.supportCallManager;
    const reply_markup = {
      inline_keyboard: [[{ text: 'Позвать менеджера 👩‍💻', callback_data: 'support_ask' }]],
    };
    const sent = await bot.telegram.sendMessage(Number(chatId), text, {
      message_thread_id: GENERAL_TOPIC_THREAD_ID,
      reply_markup,
    });
    await bot.telegram.pinChatMessage(Number(chatId), sent.message_id);
    logger.info('Support message sent and pinned in group', { chatId });
  } catch (err) {
    logger.warn('Support pin message failed (group may have no topics or bot no pin permission)', {
      chatId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
