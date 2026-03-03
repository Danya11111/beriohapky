import { Request, Response } from 'express';
import { buildSuccessResponse } from '../utils/response';
import { UnauthorizedError, ValidationError } from '../../utils/errors';
import { getBot } from '../../bot/bot';
import { config } from '../../config';
import { customerData } from '../../config/customer-data';
import { logger } from '../../utils/logger';
import { clearSupportSession, setSupportPending } from '../../bot/support/support.service';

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

class SupportController {
  async request(req: Request, res: Response): Promise<void> {
    const telegramUser = (req as any).user as { id: number; username?: string } | undefined;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }

    if (!config.support.groupChatId) {
      throw new ValidationError('Support group chat id is not configured');
    }

    await clearSupportSession(telegramUser.id);
    await setSupportPending(telegramUser.id);

    const bot = getBot();

    const promptMessage = customerData.botMessages.supportPrompt;
    // Сообщение с кнопкой «Позвать менеджера» отправляется и крепится у клиента один раз после согласия с правилами, не при нажатии «Написать в поддержку».
    try {
      await bot.telegram.sendMessage(telegramUser.id, promptMessage);
      await bot.telegram.sendMessage(telegramUser.id, customerData.botMessages.supportCallManager, {
        reply_markup: {
          inline_keyboard: [[{ text: 'Позвать менеджера 👩‍💻', callback_data: 'support_ask' }]],
        },
      } as any);
    } catch (error) {
      logger.error('Support request: failed to send prompt to user', {
        error: serializeTelegramError(error),
        telegramId: telegramUser.id,
        ua: req.headers['user-agent'],
        ip: (req as any).ip,
      });
      throw new ValidationError(
        'Не удалось отправить сообщение в чат с ботом.\n' +
          'Пожалуйста:\n' +
          '1) отключите VPN (если включён);\n' +
          '2) откройте чат с ботом и нажмите «Start»;\n' +
          '3) попробуйте снова.'
      );
    }

    res.json(buildSuccessResponse({ ok: true }));
  }
}

export const supportController = new SupportController();

