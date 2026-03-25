/**
 * Client bot menu: Reply-клавиатура (Мои бонусы, Мои заказы, Поддержка, Профиль).
 * Built only on backend; all callbacks validate telegram_id (no IDOR).
 */

import { db } from '../../database/connection';
import { getOpenTicketByTelegramId } from '../support/support.service';
import { logger } from '../../utils/logger';
import { buildOrdersWebAppUrl, buildProfileWebAppUrl, getWebAppBaseUrl } from '../../utils/telegram-links';

const NEW_ORDERS_HOURS = 24;

export interface MenuState {
  hasOrders: boolean;
  hasNewOrders: boolean;
  hasOpenSupport: boolean;
}

/**
 * Fetches user state for dynamic menu (orders, support, promos).
 * Safe: no PII in logs; errors return safe defaults so menu still renders.
 */
export async function getMenuState(telegramId: number): Promise<MenuState> {
  const state: MenuState = {
    hasOrders: false,
    hasNewOrders: false,
    hasOpenSupport: false,
  };

  try {
    const [ordersRow, ticket] = await Promise.all([
      db.query<{ has_orders: string; has_new: string }>(
        `SELECT
           (SELECT 1 FROM orders o INNER JOIN users u ON o.user_id = u.id WHERE u.telegram_id = $1 LIMIT 1) IS NOT NULL AS has_orders,
           (SELECT 1 FROM orders o INNER JOIN users u ON o.user_id = u.id
            WHERE u.telegram_id = $1
              AND (o.updated_at > NOW() - INTERVAL '${NEW_ORDERS_HOURS} hours'
                   OR o.status IN ('new', 'pending_confirmation'))
            LIMIT 1) IS NOT NULL AS has_new`,
        [telegramId]
      ),
      getOpenTicketByTelegramId(telegramId),
    ]);

    const r = ordersRow.rows[0];
    state.hasOrders = Boolean(r?.has_orders);
    state.hasNewOrders = Boolean(r?.has_new);
    state.hasOpenSupport = ticket != null;
  } catch (err) {
    logger.error('getMenuState failed', {
      message: err instanceof Error ? err.message : String(err),
    });
  }

  return state;
}

/** Кнопка Reply-клавиатуры: текст и опционально web_app. */
export type ReplyKeyboardButton = { text: string; web_app?: { url: string } };

/**
 * Строит Reply-клавиатуру главного меню.
 * «Мои заказы» и «Профиль» с web_app открывают Mini App напрямую (работало корректно ранее).
 */
export function buildReplyMenuKeyboard(state: MenuState, webappBaseUrl: string): ReplyKeyboardButton[][] {
  const base = getWebAppBaseUrl(webappBaseUrl || '');
  const profileUrl = base ? buildProfileWebAppUrl(base) : '';
  const ordersUrl = base ? buildOrdersWebAppUrl(base) : '';
  const supportLabel = '💬 Поддержка';
  const bonusButton: ReplyKeyboardButton = { text: '🎁 Мои бонусы' };
  const ordersButton: ReplyKeyboardButton = ordersUrl
    ? { text: '📦 Мои заказы', web_app: { url: ordersUrl } }
    : { text: '📦 Мои заказы' };
  const supportButton: ReplyKeyboardButton = { text: supportLabel };
  const profileButton: ReplyKeyboardButton = profileUrl
    ? { text: '👤 Профиль', web_app: { url: profileUrl } }
    : { text: '👤 Профиль' };

  // Compact 2x2 layout (same button names, different visual format).
  return [
    [bonusButton, ordersButton],
    [supportButton, profileButton],
  ];
}
