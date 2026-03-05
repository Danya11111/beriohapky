import crypto from 'crypto';
import { config } from '../config';
import { logger } from './logger';
import { TelegramUser } from '../types/telegram';

export interface TelegramInitDataPayload {
  user?: TelegramUser;
  auth_date?: number;
  hash?: string;
  chat_instance?: string;
  query_id?: string;
  /** Из ?start= при переходе в бота, передаётся в initData при открытии Mini App */
  start_param?: string;
}

function safeJsonParse<T>(value: string): T | null {
  try {
    return JSON.parse(value) as T;
  } catch {
    return null;
  }
}

function safeDecodeURIComponent(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function toTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const s = value.trim();
  return s.length ? s : null;
}

function sanitizeTelegramUser(raw: unknown): TelegramUser | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const u = raw as Record<string, unknown>;

  // Required: id, first_name
  const idRaw = u.id;
  const idNum =
    typeof idRaw === 'number'
      ? idRaw
      : typeof idRaw === 'string' && idRaw.trim()
        ? Number(idRaw.trim())
        : NaN;
  if (!Number.isFinite(idNum) || idNum <= 0) return undefined;

  const firstName = toTrimmedString(u.first_name);
  // Some clients may pass empty/invalid first_name; keep auth working by using a safe fallback.
  const safeFirstName = firstName && firstName.length > 0 ? firstName : 'Пользователь';

  const out: TelegramUser = {
    id: Math.floor(Number(idNum)),
    first_name: safeFirstName.slice(0, 100),
  };

  // Optional fields: keep only if type is correct; drop null/objects/etc.
  if (typeof u.is_bot === 'boolean') out.is_bot = u.is_bot;

  const lastName = toTrimmedString(u.last_name);
  if (lastName != null) out.last_name = lastName.slice(0, 100);

  const username = toTrimmedString(u.username);
  if (username != null) out.username = username.slice(0, 100);

  const languageCode = toTrimmedString(u.language_code);
  if (languageCode != null) out.language_code = languageCode.slice(0, 8);

  if (typeof u.allows_write_to_pm === 'boolean') out.allows_write_to_pm = u.allows_write_to_pm;

  const photoUrl = toTrimmedString(u.photo_url);
  if (photoUrl != null) out.photo_url = photoUrl.slice(0, 2000);

  return out;
}

function parseTelegramUserParam(userStr: string): TelegramUser | undefined {
  // Telegram sends `user` as JSON string, usually URL-encoded once.
  // In the wild, we sometimes see double-encoding (e.g. "%7B%22id%22...%7D") depending on client/proxy.
  const candidates: string[] = [userStr];
  const decoded1 = safeDecodeURIComponent(userStr);
  if (decoded1) candidates.push(decoded1);
  const decoded2 = decoded1 ? safeDecodeURIComponent(decoded1) : null;
  if (decoded2) candidates.push(decoded2);

  for (const c of candidates) {
    const parsed = safeJsonParse<unknown>(c.trim());
    const sanitized = sanitizeTelegramUser(parsed);
    if (sanitized) return sanitized;
  }
  return undefined;
}

/**
 * Валидация данных от Telegram WebApp
 * Проверяет подпись данных используя bot token
 */
export function validateTelegramWebAppData(
  initData: string,
  botToken: string
): boolean {
  try {
    // Парсинг initData
    const urlParams = new URLSearchParams(initData);
    const hash = urlParams.get('hash');
    urlParams.delete('hash');

    if (!hash) {
      logger.warn('Telegram WebApp validation failed: no hash');
      return false;
    }

    // Сортировка параметров
    const dataCheckString = Array.from(urlParams.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`)
      .join('\n');

    // Создание секретного ключа
    const secretKey = crypto
      .createHmac('sha256', 'WebAppData')
      .update(botToken)
      .digest();

    // Вычисление хеша
    const calculatedHash = crypto
      .createHmac('sha256', secretKey)
      .update(dataCheckString)
      .digest('hex');

    // Проверка хеша
    const isValid = calculatedHash === hash;

    if (!isValid) {
      logger.warn('Telegram WebApp validation failed: invalid hash');
    }

    return isValid;
  } catch (error) {
    logger.error('Error validating Telegram WebApp data:', error);
    return false;
  }
}

/**
 * Извлечение данных пользователя из initData
 */
export function parseTelegramWebAppData(initData: string): TelegramInitDataPayload {
  try {
    const urlParams = new URLSearchParams(initData);
    const userStr = urlParams.get('user');

    const authDateRaw = urlParams.get('auth_date');
    const authDate = authDateRaw ? parseInt(authDateRaw, 10) : undefined;

    const startParamRaw = urlParams.get('start_param');
    const startParam = typeof startParamRaw === 'string' && startParamRaw.trim()
      ? startParamRaw.trim().slice(0, 50).replace(/[^a-z0-9_-]/gi, '_').toLowerCase()
      : undefined;

    return {
      user: userStr ? parseTelegramUserParam(userStr) : undefined,
      auth_date: Number.isFinite(authDate as number) ? authDate : undefined,
      hash: urlParams.get('hash') || undefined,
      chat_instance: urlParams.get('chat_instance') || undefined,
      query_id: urlParams.get('query_id') || undefined,
      start_param: startParam || undefined,
    };
  } catch (error) {
    logger.error('Error parsing Telegram WebApp data:', error);
    return {};
  }
}

/**
 * Проверка актуальности данных (по умолчанию не старше 24 часов)
 */
export function isTelegramDataFresh(authDate?: number, maxAgeSeconds = 86400): boolean {
  if (!authDate) {
    return false;
  }

  const now = Math.floor(Date.now() / 1000);
  return now - authDate < maxAgeSeconds;
}
