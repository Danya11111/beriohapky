/**
 * Safety boundary: test order creation and rollback.
 * ALLOW_TEST_ORDERS and ALLOW_E2E_ROLLBACK must be explicitly true.
 * When flags are false — abort with clear error. No test logic leaks into production.
 */
import { config } from '../config';
import { ValidationError } from './errors';

/** Prefix marking test-created orders. Used in comment field. */
export const TEST_ORDER_COMMENT_PREFIX = '[E2E_TEST]';

/** Returns true if comment indicates a test order. */
export function isTestOrderComment(comment: string | null | undefined): boolean {
  const s = (comment ?? '').trim();
  return s.startsWith(TEST_ORDER_COMMENT_PREFIX);
}

/** Substring that marks test orders in comment or card text (e.g. "Тестовый заказ"). */
const TEST_ORDER_MARKER = 'тестовый заказ';

/** Returns true if order is a test order (comment or card text contains test marker). */
export function isTestOrder(comment: string | null | undefined, cardText?: string | null | undefined): boolean {
  if (isTestOrderComment(comment)) return true;
  const c = (comment ?? '').trim().toLowerCase();
  const card = (cardText ?? '').trim().toLowerCase();
  return c.includes(TEST_ORDER_MARKER) || card.includes(TEST_ORDER_MARKER);
}

/**
 * Throws if payload has test order marker but ALLOW_TEST_ORDERS is false.
 * Call before creating order.
 */
export function guardTestOrderCreate(comment: string | null | undefined): void {
  if (!isTestOrderComment(comment)) return;
  if (!config.testing.allowTestOrders) {
    throw new ValidationError(
      'Test orders are disabled. Set ALLOW_TEST_ORDERS=true to create test orders.'
    );
  }
}

/**
 * Throws if order is a test order and ALLOW_E2E_ROLLBACK is false.
 * Call before cancelling order.
 */
export function guardTestOrderRollback(comment: string | null | undefined): void {
  if (!isTestOrderComment(comment ?? '')) return;
  if (!config.testing.allowE2eRollback) {
    throw new ValidationError(
      'E2E rollback is disabled. Set ALLOW_E2E_ROLLBACK=true to cancel test orders.'
    );
  }
}
