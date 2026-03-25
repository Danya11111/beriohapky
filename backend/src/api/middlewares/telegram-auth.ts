import { NextFunction, Request, Response } from 'express';
import Joi from 'joi';
import { config } from '../../config';
import { UnauthorizedError } from '../../utils/errors';
import { logger } from '../../utils/logger';
import {
  isTelegramDataFresh,
  parseTelegramWebAppData,
  validateTelegramWebAppData,
} from '../../utils/telegram-validator';

const headerSchema = Joi.object({
  // initData can be quite large (user/photo_url/etc). Keep below typical proxy header limits.
  'x-telegram-init-data': Joi.string().trim().min(10).max(12000).required(),
}).unknown(true);

const payloadSchema = Joi.object({
  start_param: Joi.string().trim().max(50).optional(),
  user: Joi.object({
    id: Joi.number().integer().positive().required(),
    is_bot: Joi.boolean().optional(),
    first_name: Joi.string().trim().max(100).required(),
    last_name: Joi.string().trim().max(100).optional(),
    username: Joi.string().trim().max(100).optional(),
    language_code: Joi.string().max(8).optional(),
    allows_write_to_pm: Joi.boolean().optional(),
    // `photo_url` is optional; some clients may send non-URL strings.
    // Do not fail auth because of an optional field.
    photo_url: Joi.string().trim().max(2000).optional(),
  }).required(),
  auth_date: Joi.number().integer().required(),
  hash: Joi.string().hex().length(64).required(),
  chat_instance: Joi.string().trim().min(1).optional(),
  query_id: Joi.string().trim().optional(),
});

/** TTL авторизации через Telegram initData (секунды). Конфигурируется через INIT_DATA_TTL_SECONDS.
 * Выбран баланс: слишком короткий — пользователь часто перезаходит; слишком длинный — риск replay.
 * Рекомендуется 24ч (86400). При истечении — понятная ошибка и перезапуск Mini App.
 * Не доверять фронту: подпись initData проверяется только на backend; фронт может подделать payload. */
function getAuthTtlSeconds(): number {
  const ttl = config.telegram.initDataTtlSeconds;
  return Number.isFinite(ttl) && ttl > 0 ? ttl : 86400;
}

function getInitDataMeta(req: Request): { present: boolean; length: number | null; type: string } {
  const raw = (req.headers as any)['x-telegram-init-data'] as unknown;
  if (typeof raw === 'string') return { present: raw.length > 0, length: raw.length, type: 'string' };
  if (Array.isArray(raw)) return { present: raw.length > 0, length: raw.join(',').length, type: 'array' };
  if (raw == null) return { present: false, length: null, type: 'missing' };
  return { present: true, length: null, type: typeof raw };
}

function payloadPathToCode(path: string): string {
  // Keep codes short and avoid sensitive substrings like "name" / "hash".
  switch (path) {
    case 'user':
      return 'user_missing';
    case 'user.id':
      return 'user_id';
    case 'user.first_name':
      return 'user_first';
    case 'user.last_name':
      return 'user_last';
    case 'user.username':
      return 'user_username';
    case 'auth_date':
      return 'auth_date';
    case 'hash':
      return 'sig';
    default:
      return 'other';
  }
}

export async function telegramAuthMiddleware(req: Request, _res: Response, next: NextFunction) {
  try {
    const allowE2eTestHeader = process.env.E2E_TEST_MODE === 'true';
    // Test bypass: when NODE_ENV=test, accept x-test-telegram-user header with JSON {id, first_name, username?}
    if (process.env.NODE_ENV === 'test' || allowE2eTestHeader) {
      const testUserRaw = req.headers['x-test-telegram-user'];
      if (typeof testUserRaw === 'string') {
        try {
          const testUser = JSON.parse(testUserRaw) as { id: number; first_name: string; username?: string };
          if (testUser?.id != null && typeof testUser.first_name === 'string') {
            Object.defineProperty(req, 'user', {
              value: Object.freeze({
                id: Number(testUser.id),
                first_name: String(testUser.first_name),
                username: testUser.username ?? undefined,
              }),
              writable: false,
              configurable: false,
            });
            return next();
          }
        } catch {
          /* fall through to normal auth */
        }
      }
    }

    const { error, value } = headerSchema.validate(req.headers, { stripUnknown: true, allowUnknown: true });
    if (error) {
      const meta = getInitDataMeta(req);
      logger.warn('Telegram auth failed: missing init data', {
        path: req.path,
        method: req.method,
        initDataPresent: meta.present,
        initLen: meta.length,
        initDataType: meta.type,
        ua: req.headers['user-agent'],
        ip: (req as any).ip,
      });
      return next(
        new UnauthorizedError(
          'Не удалось подтвердить авторизацию. Откройте мини‑приложение заново из Telegram (меню бота или кнопка «Открыть»).',
          'init_data_missing'
        )
      );
    }

    const initData = value['x-telegram-init-data'] as string;

    const isValid = validateTelegramWebAppData(initData, config.telegram.botToken);
    if (!isValid) {
      logger.warn('Telegram auth failed: invalid init data signature', {
        path: req.path,
        method: req.method,
        initLen: initData?.length ?? null,
        ua: req.headers['user-agent'],
        ip: (req as any).ip,
      });
      return next(
        new UnauthorizedError(
          'Не удалось подтвердить авторизацию. Откройте мини‑приложение заново из Telegram (меню бота или кнопка «Открыть»).',
          'init_data_invalid_signature'
        )
      );
    }

    const parsed = parseTelegramWebAppData(initData);
    const { error: payloadError, value: validatedPayload } = payloadSchema.validate(parsed, {
      stripUnknown: true,
    });
    if (payloadError) {
      const detailPaths = (payloadError.details || [])
        .map((d) => (Array.isArray(d.path) ? d.path.join('.') : String(d.path)))
        .filter(Boolean)
        .slice(0, 10);
      const codes = detailPaths.map(payloadPathToCode);
      const userAny = (parsed as any)?.user as any;
      const userObj = userAny && typeof userAny === 'object' ? (userAny as Record<string, unknown>) : null;
      const hasOwn = (k: string) => (!!userObj ? Object.prototype.hasOwnProperty.call(userObj, k) : false);
      const typeOf = (v: unknown) => (v === null ? 'null' : typeof v);
      const strLen = (v: unknown) => (typeof v === 'string' ? v.length : undefined);
      logger.warn('Telegram auth failed: invalid init data payload', {
        originalUrl: (req as any).originalUrl ?? undefined,
        path: req.path,
        method: req.method,
        initLen: initData?.length ?? null,
        // Do not log values; only codes/flags.
        payloadErrorCodes: codes.length ? codes : undefined,
        parsedHasUser: !!(parsed as any)?.user,
        parsedHasAuthDate: typeof (parsed as any)?.auth_date === 'number',
        parsedHasSig: typeof (parsed as any)?.hash === 'string',
        userHasId: typeof userAny?.id === 'number',
        userHasFirst: typeof userAny?.first_name === 'string' && String(userAny.first_name).trim().length > 0,
        // Field-type diagnostics (helpful for cases like last_name=null coming from some Telegram clients).
        userLastPresent: hasOwn('last_name'),
        userLastType: typeOf(userObj?.last_name),
        userLastLen: strLen(userObj?.last_name),
        userUsernamePresent: hasOwn('username'),
        userUsernameType: typeOf(userObj?.username),
        userUsernameLen: strLen(userObj?.username),
        userLangPresent: hasOwn('language_code'),
        userLangType: typeOf(userObj?.language_code),
        userLangLen: strLen(userObj?.language_code),
        userPhotoPresent: hasOwn('photo_url'),
        userPhotoType: typeOf(userObj?.photo_url),
        userPhotoLen: strLen(userObj?.photo_url),
        userAllowsWritePresent: hasOwn('allows_write_to_pm'),
        userAllowsWriteType: typeOf(userObj?.allows_write_to_pm),
        ua: req.headers['user-agent'],
        ip: (req as any).ip,
      });
      return next(
        new UnauthorizedError(
          'Не удалось подтвердить авторизацию. Откройте мини‑приложение заново из Telegram (меню бота или кнопка «Открыть»).',
          'init_data_invalid_payload'
        )
      );
    }

    if (!isTelegramDataFresh(validatedPayload.auth_date, getAuthTtlSeconds())) {
      logger.warn('Telegram auth failed: init data expired', {
        path: req.path,
        method: req.method,
        authDate: validatedPayload.auth_date,
        ttlSeconds: getAuthTtlSeconds(),
        ua: req.headers['user-agent'],
        ip: (req as any).ip,
      });
      return next(
        new UnauthorizedError(
          'Сессия истекла. Закройте мини‑приложение и откройте его снова из Telegram (меню бота или кнопка «Открыть»).',
          'init_data_expired'
        )
      );
    }

    if (Object.prototype.hasOwnProperty.call(req, 'user')) {
      const existing = (req as Request & { user?: { id?: number } }).user;
      if (existing && typeof existing.id === 'number') {
        // Middleware can be mounted multiple times on nested admin routes.
        // If user is already validated, treat as idempotent and continue.
        return next();
      }
    }

    const startParam = typeof validatedPayload.start_param === 'string' && validatedPayload.start_param.trim()
      ? validatedPayload.start_param.trim().slice(0, 50).replace(/[^a-z0-9_-]/gi, '_').toLowerCase()
      : undefined;
    Object.defineProperty(req, 'user', {
      value: Object.freeze({
        ...validatedPayload.user,
        start_param: startParam,
      }),
      writable: false,
      configurable: false,
    });
    return next();
  } catch (error) {
    return next(error as Error);
  }
}
