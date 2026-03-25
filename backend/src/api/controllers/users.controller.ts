import { Request, Response } from 'express';
import { buildSuccessResponse } from '../utils/response';
import { UnauthorizedError, ValidationError } from '../../utils/errors';
import { db } from '../../database/connection';
import { logger } from '../../utils/logger';
import { normalizePhone } from '../../utils/phone';
import { getBot } from '../../bot/bot';
import { config } from '../../config';
import { customerData } from '../../config/customer-data';
import { sendSupportMessageAndPinToUser } from '../../bot/support/support-pin';
import {
  claimWelcomeBonus as claimWelcomeBonusService,
  getLoyaltyInfoByTelegramId,
  getWelcomeBonusClaimed,
  grantWelcomeBonusIfNeeded,
  upsertUserFromTelegram,
} from '../../services/loyalty.service';
import { decrypt, encrypt, piiSearchHash } from '../../services/crypto.service';
import { normalizeSourceCode, resolveSourceCandidate } from '../../services/attribution.service';
import { buildProfileWebAppUrl } from '../../utils/telegram-links';

const formatMessage = (lines: string[], placeholders: Record<string, string>) =>
  lines
    .map((line) =>
      Object.keys(placeholders).reduce(
        (result, key) => result.replaceAll(`{${key}}`, placeholders[key]),
        line
      )
    )
    .join('\n');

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

async function sendWelcomeAndSupportToTelegramUser(telegramId: number, firstName: string): Promise<void> {
  const bot = getBot();

  // Short confirmation (equivalent to callback "Спасибо! Добро пожаловать.")
  try {
    await bot.telegram.sendMessage(telegramId, 'Спасибо! Согласие подтверждено ✅');
  } catch (e) {
    logger.warn('acceptPrivacyPolicy: failed to send confirmation message', {
      telegramId,
      error: serializeTelegramError(e),
    });
  }

  // Welcome message with catalog buttons (same idea as /start flow)
  try {
    const channelUrl =
      (customerData.delivery as { channelUrl?: string }).channelUrl || customerData.contacts.social.telegram || '';
    const welcomeMessage = formatMessage(customerData.botMessages.existingUserWelcome, {
      name: firstName,
      phone: customerData.contacts.phone,
      channelUrl: channelUrl || 'https://t.me/beriohapky21',
    });

    const isHttps = config.telegram.webappUrl.startsWith('https://');
    const isLocalhost =
      config.telegram.webappUrl.includes('localhost') || config.telegram.webappUrl.includes('127.0.0.1');
    const profileUrl = buildProfileWebAppUrl(config.telegram.webappUrl);

    if (isHttps || isLocalhost) {
      const inlineKeyboard = [
        [{ text: '🎁 Получить 500 бонусов', web_app: { url: profileUrl } }],
        ...(channelUrl ? [[{ text: '📢 Перейти в канал', url: channelUrl }]] : []),
      ];
      await bot.telegram.sendMessage(telegramId, welcomeMessage, {
        reply_markup: { inline_keyboard: inlineKeyboard } as any,
      });
    } else {
      await bot.telegram.sendMessage(
        telegramId,
        welcomeMessage +
          '\\n\\n⚠️ Каталог будет доступен после настройки HTTPS для Mini App.\\nДля тестирования используйте команду /menu',
        {
          reply_markup: {
            keyboard: [[{ text: '/menu' }]],
            resize_keyboard: true,
          },
        } as any
      );
    }
  } catch (e) {
    logger.warn('acceptPrivacyPolicy: failed to send welcome message', {
      telegramId,
      error: serializeTelegramError(e),
    });
  }

  // Always (re)send & pin support message (handles "clear chat history" case too)
  try {
    await sendSupportMessageAndPinToUser(telegramId);
  } catch (e) {
    logger.warn('acceptPrivacyPolicy: failed to send/pin support message', {
      telegramId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

// CHANGE: display name from overrides or Telegram; no PII in audit
function buildDisplayName(
  telegramUser: { first_name?: string; last_name?: string },
  overrides: { first_name_override: string | null; last_name_override: string | null; middle_name_override: string | null },
  fallbackName: string | null
): string {
  const first = overrides.first_name_override?.trim() || telegramUser.first_name?.trim() || '';
  const last = overrides.last_name_override?.trim() || telegramUser.last_name?.trim() || '';
  const middle = overrides.middle_name_override?.trim() || '';
  const parts = [last, first, middle].filter(Boolean);
  return parts.length ? parts.join(' ') : (fallbackName || '');
}

const NAME_MAX_LENGTH = 120;
const NAME_REGEX = /^[\p{L}\p{M}\s\-']+$/u;

function validateNamePart(value: string): string {
  const t = value.trim().slice(0, NAME_MAX_LENGTH);
  if (t && !NAME_REGEX.test(t)) {
    throw new ValidationError('Имя может содержать только буквы (кириллица/латиница), пробелы, дефис, апостроф');
  }
  return t;
}

class UsersController {
  async getMe(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }
    if (!Number.isFinite(Number((telegramUser as { id?: unknown }).id))) {
      logger.warn('user_init_invalid_telegram_id', {
        status: 'user_init_invalid_telegram_id',
        hasUser: true,
      });
      throw new UnauthorizedError('Invalid Telegram user id');
    }

    const userRow = await upsertUserFromTelegram(telegramUser);
    const startParamSigned = normalizeSourceCode((telegramUser as { start_param?: string })?.start_param);
    const startParamBody = normalizeSourceCode((req.body as { start_param?: string } | undefined)?.start_param);
    const startParamQuery = normalizeSourceCode(
      typeof req.query?.start_param === 'string'
        ? req.query.start_param
        : typeof req.query?.source === 'string'
          ? req.query.source
          : null
    );
    const initDataValid = true;
    let pendingFound = false;
    let pendingExpiredFound = false;
    let resolvedSource: string | null = null;
    let attributionStatus = 'no_source_available';
    let action = 'none';
    let scenario = 'no_source';

    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const userSourceResult = await client.query<{
        source: string | null;
        initial_source: string | null;
        last_source_param: string | null;
      }>(
        `SELECT source, initial_source, last_source_param
         FROM users
         WHERE telegram_id = $1
         FOR UPDATE`,
        [telegramUser.id]
      );
      const userSourceRow = userSourceResult.rows[0] || { source: null, initial_source: null, last_source_param: null };
      const hasPrimarySource = !!(userSourceRow.source && userSourceRow.source !== 'telegram_bot');

      let pendingSource: string | null = null;
      if (!startParamSigned && !startParamBody && !startParamQuery) {
        const pendingResult = await client.query<{ id: string; source_code: string }>(
          `SELECT id, source_code
           FROM telegram_start_payloads
           WHERE telegram_id = $1
             AND consumed_at IS NULL
             AND expires_at > NOW()
           ORDER BY created_at DESC
           LIMIT 1
           FOR UPDATE SKIP LOCKED`,
          [telegramUser.id]
        );
        if (pendingResult.rows.length > 0) {
          pendingFound = true;
          pendingSource = normalizeSourceCode(pendingResult.rows[0].source_code);
        } else {
          const expiredResult = await client.query<{ id: string }>(
            `SELECT id
             FROM telegram_start_payloads
             WHERE telegram_id = $1
               AND consumed_at IS NULL
               AND expires_at <= NOW()
             LIMIT 1`,
            [telegramUser.id]
          );
          pendingExpiredFound = expiredResult.rows.length > 0;
          if (pendingExpiredFound) {
            const markedExpired = await client.query<{ cnt: string }>(
              `WITH marked AS (
                 UPDATE telegram_start_payloads
                 SET consumed_at = COALESCE(consumed_at, NOW())
                 WHERE telegram_id = $1
                   AND consumed_at IS NULL
                   AND expires_at <= NOW()
                 RETURNING 1
               )
               SELECT COUNT(*)::text AS cnt FROM marked`,
              [telegramUser.id]
            );
            logger.info('pending_source_expired', {
              status: 'pending_source_expired',
              telegram_id: telegramUser.id,
              marked_expired_count: parseInt(markedExpired.rows[0]?.cnt ?? '0', 10) || 0,
            });
          }
        }
      }

      const resolved = resolveSourceCandidate({
        signedStartParam: startParamSigned,
        bodyStartParam: startParamBody,
        queryStartParam: startParamQuery,
        pendingSource,
      });
      resolvedSource = resolved.source;
      if (resolvedSource) {
        if (resolved.origin === 'signed') {
          scenario = 'direct_start_param';
          attributionStatus = 'direct_start_param_used';
        } else if (resolved.origin === 'pending') {
          scenario = 'pending_fallback';
          attributionStatus = 'pending_source_fallback_used';
        } else {
          scenario = 'request_param_fallback';
          attributionStatus = 'request_start_param_used';
        }
        if (!hasPrimarySource) {
          await client.query(
            `UPDATE users
             SET source = $1,
                 initial_source = COALESCE(initial_source, $1),
                 last_source_param = $1,
                 updated_at = NOW()
             WHERE telegram_id = $2`,
            [resolvedSource, telegramUser.id]
          );
          action = 'source_applied';
          logger.info('initial_source_saved', {
            status: 'initial_source_saved',
            telegram_id: telegramUser.id,
            source_code: resolvedSource,
            scenario,
          });
        } else {
          await client.query(
            `UPDATE users
             SET last_source_param = $1,
                 updated_at = NOW()
             WHERE telegram_id = $2`,
            [resolvedSource, telegramUser.id]
          );
          action = 'last_source_updated_only';
          attributionStatus =
            resolved.origin === 'signed'
              ? 'repeat_deeplink_ignored'
              : resolved.origin === 'pending'
                ? 'pending_last_param_applied'
                : 'request_last_param_applied';
          logger.info('source_preserved', {
            status: 'source_preserved',
            telegram_id: telegramUser.id,
            source_existing: userSourceRow.source,
            source_last_param: resolvedSource,
            scenario,
          });
          if (resolved.origin === 'pending') {
            logger.info('pending_found_but_source_preserved', {
              status: 'pending_found_but_source_preserved',
              telegram_id: telegramUser.id,
              source_existing: userSourceRow.source,
              pending_source: pendingSource,
            });
          }
        }

        if (resolved.origin === 'pending' && pendingSource) {
          await client.query(
            `UPDATE telegram_start_payloads
             SET consumed_at = NOW()
             WHERE telegram_id = $1`,
            [telegramUser.id]
          );
        }
      } else {
        scenario = 'no_source';
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    logger.info('user_init_attribution', {
      telegram_id: telegramUser.id,
      initDataValid,
      startParamSigned: startParamSigned || null,
      startParamBody: startParamBody || null,
      startParamQuery: startParamQuery || null,
      pendingFound,
      pendingExpiredFound,
      resolvedSource: resolvedSource || null,
      attribution_status: attributionStatus,
      action,
      scenario,
    });
    if (startParamSigned && ((startParamBody && startParamBody !== startParamSigned) || (startParamQuery && startParamQuery !== startParamSigned))) {
      logger.warn('start_param_mismatch_signed_vs_request', {
        status: 'start_param_mismatch_signed_vs_request',
        telegram_id: telegramUser.id,
        startParamSigned,
        startParamBody: startParamBody || null,
        startParamQuery: startParamQuery || null,
      });
    }
    if (!resolvedSource) {
      logger.info('no_source_available', {
        status: 'no_source_available',
        telegram_id: telegramUser.id,
        scenario,
      });
    }

    const loyalty = await getLoyaltyInfoByTelegramId(telegramUser.id);
    const welcomeBonusClaimed = await getWelcomeBonusClaimed(telegramUser.id);

    // CHANGE: return display name from overrides or Telegram
    const overrideRow = await db.query<{
      first_name_override: string | null;
      last_name_override: string | null;
      middle_name_override: string | null;
    }>(
      `SELECT first_name_override, last_name_override, middle_name_override FROM users WHERE telegram_id = $1`,
      [telegramUser.id]
    );
    const overrides = overrideRow.rows[0] || {
      first_name_override: null,
      last_name_override: null,
      middle_name_override: null,
    };
    const displayName = buildDisplayName(telegramUser, overrides, userRow.name);

    // SECURITY: admin access derived from ADMIN_TELEGRAM_IDS only.
    const idStr = String(telegramUser.id);
    const isAdmin = config.admin.telegramIds.some((id) => String(id) === idStr);

    res.json(
      buildSuccessResponse({
        telegramId: telegramUser.id,
        username: telegramUser.username || null,
        isAdmin,
        name: displayName,
        firstNameOverride: overrides.first_name_override ?? null,
        lastNameOverride: overrides.last_name_override ?? null,
        middleNameOverride: overrides.middle_name_override ?? null,
        telegramFirstName: telegramUser.first_name ?? null,
        telegramLastName: telegramUser.last_name ?? null,
        photoUrl: (telegramUser as { photo_url?: string })?.photo_url ?? null,
        phone: userRow.phone,
        email: userRow.email,
        privacyPolicyAcceptedAt: userRow.privacy_policy_accepted_at ? userRow.privacy_policy_accepted_at.toISOString() : null,
        privacyPolicyVersion: userRow.privacy_policy_version ?? null,
        welcomeBonusClaimed,
        bonus: {
          balance: loyalty.bonusBalance,
          totalSpent: loyalty.totalSpent,
          cashbackPercent: loyalty.cashbackPercent,
          welcomeBonus: loyalty.welcomeBonus,
          maxSpendPercent: loyalty.maxSpendPercent,
        },
      })
    );
  }

  /** PATCH /api/users/me/name — update display name overrides (audit without PII). Empty string = clear override. */
  async updateMeName(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }
    const body = (req.body || {}) as { firstName?: string | null; lastName?: string | null; middleName?: string | null };
    const current = await db.query<{ first_name_override: string | null; last_name_override: string | null; middle_name_override: string | null }>(
      `SELECT first_name_override, last_name_override, middle_name_override FROM users WHERE telegram_id = $1`,
      [telegramUser.id]
    );
    const row = current.rows[0];
    const first =
      body.firstName === undefined
        ? (row?.first_name_override ?? null)
        : (body.firstName === null || body.firstName === '' ? null : validateNamePart(String(body.firstName)));
    const last =
      body.lastName === undefined
        ? (row?.last_name_override ?? null)
        : (body.lastName === null || body.lastName === '' ? null : validateNamePart(String(body.lastName)));
    const middle =
      body.middleName === undefined
        ? (row?.middle_name_override ?? null)
        : (body.middleName === null || body.middleName === '' ? null : validateNamePart(String(body.middleName)));

    await db.query(
      `UPDATE users SET first_name_override = $2, last_name_override = $3, middle_name_override = $4, updated_at = NOW() WHERE telegram_id = $1`,
      [telegramUser.id, first, last, middle]
    );
    logger.info('User name overrides updated', { telegramId: telegramUser.id });
    return this.getMe(req, res);
  }

  async claimWelcomeBonus(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }

    const body = (req.body || {}) as { phone?: unknown };
    const phoneRaw = typeof body.phone === 'string' ? body.phone.trim() : '';
    if (!phoneRaw) {
      throw new ValidationError('Phone is required to claim welcome bonus');
    }

    const result = await claimWelcomeBonusService(telegramUser.id, phoneRaw, {
      first_name: telegramUser.first_name,
      last_name: telegramUser.last_name,
      username: telegramUser.username,
    });

    res.json(
      buildSuccessResponse({
        success: true,
        bonusBalance: result.bonusBalance,
        welcomeBonusClaimed: result.welcomeBonusClaimed,
      })
    );
  }

  async acceptPrivacyPolicy(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }

    const version =
      typeof (req.body as { privacy_policy_version?: string } | undefined)?.privacy_policy_version === 'string'
        ? (req.body as { privacy_policy_version: string }).privacy_policy_version.trim().slice(0, 50)
        : null;

    await upsertUserFromTelegram(telegramUser);

    // We need to know whether this is the first acceptance to avoid spamming the chat on retries.
    const existing = await db.query<{ privacy_policy_accepted_at: string | null }>(
      `SELECT privacy_policy_accepted_at FROM users WHERE telegram_id = $1`,
      [telegramUser.id]
    );
    const wasAcceptedBefore = existing.rows[0]?.privacy_policy_accepted_at != null;

    const result = await db.query(
      `UPDATE users
       SET privacy_policy_accepted_at = COALESCE(privacy_policy_accepted_at, NOW()),
           privacy_policy_version = COALESCE($2, privacy_policy_version),
           updated_at = NOW()
       WHERE telegram_id = $1
       RETURNING privacy_policy_accepted_at, privacy_policy_version`,
      [telegramUser.id, version || null]
    );
    const row = result.rows[0];

    if (!wasAcceptedBefore) {
      // Send bot messages in background: confirmation + welcome + pinned support button.
      setImmediate(() => {
        sendWelcomeAndSupportToTelegramUser(telegramUser.id, telegramUser.first_name || 'друг').catch((err) => {
          logger.warn('acceptPrivacyPolicy: background welcome/support failed', {
            telegramId: telegramUser.id,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      });
    }

    res.json(
      buildSuccessResponse({
        success: true,
        privacyPolicyAcceptedAt: row?.privacy_policy_accepted_at
          ? new Date(row.privacy_policy_accepted_at).toISOString()
          : null,
        privacyPolicyVersion: row?.privacy_policy_version ?? version ?? null,
      })
    );
  }

  async updateMe(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }

    const body = (req.body || {}) as { phone?: unknown; name?: unknown; email?: unknown };
    const phoneRaw = typeof body.phone === 'string' ? body.phone.trim() : null;
    const nameRaw = typeof body.name === 'string' ? body.name.trim() : null;
    const emailRaw = typeof body.email === 'string' ? body.email.trim() : null;

    const phone = phoneRaw ? normalizePhone(phoneRaw) || null : null;
    const name = nameRaw ? nameRaw : null;
    const email = emailRaw ? emailRaw : null;

    if (phone && phone.length > 50) {
      throw new ValidationError('Phone is too long');
    }
    if (name && name.length > 255) {
      throw new ValidationError('Name is too long');
    }
    if (email && email.length > 255) {
      throw new ValidationError('Email is too long');
    }

    // Ensure user exists
    await upsertUserFromTelegram(telegramUser);

    // If phone is being changed, we must update the account
    let phoneChanged = false;
    if (phone) {
      const current = await db.query<{ phone: string | null }>(
        `SELECT phone FROM users WHERE telegram_id = $1`,
        [telegramUser.id]
      );
      const currentDecrypted = decrypt(current.rows[0]?.phone);
      const currentNormalized = currentDecrypted ? normalizePhone(String(currentDecrypted).trim()) || null : null;
      if (currentNormalized !== phone) {
        phoneChanged = true;
      }
    }

    const phoneEnc = phone != null ? encrypt(phone) : null;
    const nameEnc = name != null ? encrypt(name) : null;
    const emailEnc = email != null ? encrypt(email) : null;
    const phoneSearchHash = phone != null ? piiSearchHash('phone', phone) : null;
    const emailSearchHash = email != null ? piiSearchHash('email', email) : null;

    // При смене телефона: обнуляем бонусы.
    await db.query(
      `UPDATE users
       SET phone = COALESCE($2, phone),
           name = COALESCE($3, name),
           email = COALESCE($4, email),
           phone_search_hash = COALESCE($7, phone_search_hash),
           email_search_hash = COALESCE($8, email_search_hash),
           telegram_username = $5,
           bonus_balance = CASE WHEN $6::boolean THEN 0 ELSE bonus_balance END,
           updated_at = NOW()
       WHERE telegram_id = $1`,
      [telegramUser.id, phoneEnc, nameEnc, emailEnc, telegramUser.username || null, phoneChanged, phoneSearchHash, emailSearchHash]
    );

    if (phoneChanged) {
      // Быстрый ответ без sync/pull — бонусы обновятся в фоне.
      const updatedRow = await db.query(
        `SELECT name, phone, email, bonus_balance, privacy_policy_accepted_at, privacy_policy_version
         FROM users WHERE telegram_id = $1`,
        [telegramUser.id]
      );
      const row = updatedRow.rows[0];
      const loyalty = await getLoyaltyInfoByTelegramId(telegramUser.id);
      const welcomeBonusClaimed = await getWelcomeBonusClaimed(telegramUser.id);
      setImmediate(() => {
        runAfterPhoneChange(telegramUser.id, {
          id: telegramUser.id,
          username: telegramUser.username,
          first_name: telegramUser.first_name,
          last_name: telegramUser.last_name,
        }).catch((err) => {
          logger.warn('updateMe: after-phone-change background failed', {
            telegramId: telegramUser.id,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      });
      res.json(
        buildSuccessResponse({
          telegramId: telegramUser.id,
          username: telegramUser.username || null,
          name: row ? decrypt(row.name) : null,
          phone: row ? decrypt(row.phone) : null,
          email: row ? decrypt(row.email) : null,
          privacyPolicyAcceptedAt: row?.privacy_policy_accepted_at ? new Date(row.privacy_policy_accepted_at).toISOString() : null,
          privacyPolicyVersion: row?.privacy_policy_version ?? null,
          welcomeBonusClaimed,
          bonus: {
            balance: Number(row?.bonus_balance ?? 0),
            totalSpent: loyalty.totalSpent,
            cashbackPercent: loyalty.cashbackPercent,
            welcomeBonus: loyalty.welcomeBonus,
            maxSpendPercent: loyalty.maxSpendPercent,
          },
        })
      );
      return;
    }

    // Телефон не менялся — возвращаем полный профиль как раньше (getMe)
    return this.getMe(req, res);
  }

  /** 152-ФЗ: запрос субъекта на выгрузку своих данных. Фиксируем запрос, обработка — ручная/по процессу. */
  async requestDataExport(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }
    await upsertUserFromTelegram(telegramUser);
    const userIdResult = await db.query(`SELECT id FROM users WHERE telegram_id = $1`, [telegramUser.id]);
    const userId = userIdResult.rows[0]?.id as number | undefined;
    if (!userId) {
      throw new UnauthorizedError('User not found');
    }
    const insert = await db.query(
      `INSERT INTO pd_subject_requests (user_id, request_type, status) VALUES ($1, 'export', 'accepted') RETURNING id, status, requested_at`,
      [userId]
    );
    const row = insert.rows[0];
    logger.info('PD subject request: data export', {
      requestId: row.id,
      userId,
      telegramId: telegramUser.id,
    });
    res.status(202).json(
      buildSuccessResponse({
        requestId: row.id,
        status: row.status,
        message:
          'Запрос на выгрузку данных принят. Мы обработаем его в течение срока, указанного в политике конфиденциальности. Обращение по контактам в разделе «О нас».',
      })
    );
  }

  /** 152-ФЗ: запрос субъекта на удаление данных. Фиксируем запрос, обработка — ручная/по процессу. */
  async requestDataDeletion(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }
    await upsertUserFromTelegram(telegramUser);
    const userIdResult = await db.query(`SELECT id FROM users WHERE telegram_id = $1`, [telegramUser.id]);
    const userId = userIdResult.rows[0]?.id as number | undefined;
    if (!userId) {
      throw new UnauthorizedError('User not found');
    }
    const insert = await db.query(
      `INSERT INTO pd_subject_requests (user_id, request_type, status) VALUES ($1, 'deletion', 'accepted') RETURNING id, status, requested_at`,
      [userId]
    );
    const row = insert.rows[0];
    logger.info('PD subject request: data deletion', {
      requestId: row.id,
      userId,
      telegramId: telegramUser.id,
    });
    res.status(202).json(
      buildSuccessResponse({
        requestId: row.id,
        status: row.status,
        message:
          'Запрос на удаление данных принят. Мы обработаем его в течение срока, указанного в политике конфиденциальности. Обращение по контактам в разделе «О нас».',
      })
    );
  }
}

/**
 * Фоновая логика после смены телефона: при необходимости — приветственный бонус.
 */
async function runAfterPhoneChange(
  telegramId: number,
  telegramUser: { id: number; username?: string; first_name?: string; last_name?: string }
): Promise<void> {
  const alreadyClaimed = await getWelcomeBonusClaimed(telegramId);
  if (!alreadyClaimed) {
    await grantWelcomeBonusIfNeeded(telegramUser);
  }
}

export const usersController = new UsersController();
