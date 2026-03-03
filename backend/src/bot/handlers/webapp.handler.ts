import { Context } from 'telegraf';
import crypto from 'crypto';
import { logger } from '../../utils/logger';
import { clearSupportSession, setSupportPending } from '../support/support.service';
import { customerData } from '../../config/customer-data';

function sha256Short(value: string): string {
  try {
    return crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
  } catch {
    return 'hash_error';
  }
}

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

export async function handleWebAppData(ctx: Context): Promise<void> {
  const message: any = ctx.message as any;
  const webAppData =
    message?.web_app_data?.data ||
    message?.web_app?.data ||
    null;

  if (!webAppData) {
    return;
  }

  try {
    // Mini App can send JSON payloads via WebApp.sendData(...)
    let parsed: any = null;
    try {
      parsed = JSON.parse(webAppData);
    } catch {
      parsed = null;
    }

    if (parsed?.type === 'support' || parsed?.action === 'support') {
      logger.info('Support requested via WebApp data', {
        fromId: ctx.from?.id,
        chatId: ctx.chat?.id,
        dataLen: typeof webAppData === 'string' ? webAppData.length : null,
        dataHash: typeof webAppData === 'string' ? sha256Short(webAppData) : null,
      });
      try {
        if (ctx.from?.id) {
          await clearSupportSession(ctx.from.id);
          await setSupportPending(ctx.from.id);
        }
        await ctx.reply(customerData.botMessages.supportPrompt);
      } catch (error) {
        logger.error('Failed to start support from WebApp', {
          error: serializeTelegramError(error),
          fromId: ctx.from?.id,
        });
        await ctx.reply(
          'Не удалось открыть поддержку.\n' +
            'Проверьте, что менеджерская группа — это супергруппа с включёнными темами (Topics) и бот добавлен админом.'
        );
      }
      return;
    }

    logger.info('WebApp data received (unhandled)', {
      fromId: ctx.from?.id,
      chatId: ctx.chat?.id,
      dataLen: typeof webAppData === 'string' ? webAppData.length : null,
      dataHash: typeof webAppData === 'string' ? sha256Short(webAppData) : null,
    });
  } catch (error) {
    logger.error('Error handling WebApp data:', {
      error: serializeTelegramError(error),
      fromId: ctx.from?.id,
      chatId: ctx.chat?.id,
    });
    await ctx.reply('Произошла ошибка при обработке данных.');
  }
}
