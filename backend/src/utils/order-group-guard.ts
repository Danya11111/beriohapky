/**
 * Guard для отправки сообщений в группу заказов.
 * DO NOT SEND FULL ORDER TO GENERAL (thread_id = 1).
 * Полный заказ и чек — только в персональную тему клиента.
 * В General разрешено ТОЛЬКО короткое уведомление (без состава заказа, без чека).
 */
import { logger } from './logger';

export const ORDER_GROUP_GENERAL_THREAD_ID = 1;

/**
 * Проверяет, что threadId — это тема клиента, а не публичные темы (General/«Заказы»).
 * Вызывать ПЕРЕД любой отправкой полного заказа или чека в группу заказов.
 * @throws Error если threadId указывает на публичный thread (General или «Заказы»)
 */
export function assertOrderTopicNotGeneral(
  threadId: number | null | undefined,
  context?: string,
  blockedThreadIds?: Array<number | null | undefined>
): asserts threadId is number {
  if (threadId == null || !Number.isFinite(threadId)) {
    logger.error('assertOrderTopicNotGeneral: threadId is missing or invalid', { threadId, context });
    throw new Error('Order topic is required for full order/receipt. DO NOT SEND FULL ORDER TO GENERAL.');
  }
  const blocked = new Set<number>([ORDER_GROUP_GENERAL_THREAD_ID]);
  (blockedThreadIds || []).forEach((id) => {
    const n = typeof id === 'number' ? id : Number(id);
    if (Number.isFinite(n)) blocked.add(n);
  });
  if (blocked.has(threadId)) {
    logger.error('BLOCKED: attempt to send full order/receipt to public thread', { threadId, context, blocked: [...blocked] });
    throw new Error('SECURITY: full order must never be sent to General/Orders feed. Use client topic only.');
  }
}

/**
 * Возвращает true, если в этот thread можно отправлять полный заказ/чек.
 * Использовать для проверки без throw (например, перед ветвлением).
 */
export function isAllowedThreadForFullOrder(threadId: number | null | undefined): threadId is number {
  return (
    threadId != null &&
    Number.isFinite(threadId) &&
    threadId !== ORDER_GROUP_GENERAL_THREAD_ID
  );
}

export function isBlockedThreadForFullOrder(
  threadId: number | null | undefined,
  blockedThreadIds?: Array<number | null | undefined>
): boolean {
  if (threadId == null || !Number.isFinite(threadId)) return true;
  try {
    assertOrderTopicNotGeneral(threadId, 'isBlockedThreadForFullOrder', blockedThreadIds);
    return false;
  } catch {
    return true;
  }
}
