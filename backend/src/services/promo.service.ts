import { PoolClient } from 'pg';
import { db } from '../database/connection';

export interface ValidatePromocodeInput {
  subtotal: number;
  deliveryCost?: number;
  code: string;
  items?: Array<{
    productId: number;
    price: number;
    quantity: number;
    categoryName?: string;
  }>;
}

export interface ValidatePromocodeResult {
  success: boolean;
  discountAmount: number;
  finalPrice: number;
  reason?: string;
  code?: string;
  discountType?: 'percent' | 'fixed';
}

type DbPromocode = {
  code: string;
  discount_type: 'percent' | 'fixed';
  discount_value: string;
  min_order_sum: string;
  usage_limit: number | null;
  usage_count: number;
  starts_at: Date | null;
  ends_at: Date | null;
  is_active: boolean;
};

function normalizeCode(value: string): string {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function buildInvalidResult(orderSum: number, reason: string): ValidatePromocodeResult {
  return { success: false, discountAmount: 0, finalPrice: orderSum, reason };
}

export async function validatePromocode(
  code: string,
  input: ValidatePromocodeInput
): Promise<ValidatePromocodeResult> {
  const subtotal = Math.max(0, Number(input.subtotal) || 0);
  const deliveryCost = Math.max(0, Number(input.deliveryCost) || 0);
  const orderSum = subtotal + deliveryCost;
  const normalizedCode = normalizeCode(code);
  if (!normalizedCode) {
    return buildInvalidResult(orderSum, 'Введите промокод');
  }

  const result = await db.query<DbPromocode>(
    `SELECT code, discount_type, discount_value, min_order_sum, usage_limit, usage_count, starts_at, ends_at, is_active
     FROM promocodes
     WHERE code = $1
     LIMIT 1`,
    [normalizedCode]
  );
  const promo = result.rows[0];
  if (!promo) {
    return buildInvalidResult(orderSum, 'Промокод не найден');
  }
  if (!promo.is_active) {
    return buildInvalidResult(orderSum, 'Промокод неактивен');
  }

  const now = Date.now();
  if (promo.starts_at && now < new Date(promo.starts_at).getTime()) {
    return buildInvalidResult(orderSum, 'Промокод ещё не активен');
  }
  if (promo.ends_at && now > new Date(promo.ends_at).getTime()) {
    return buildInvalidResult(orderSum, 'Срок действия промокода истёк');
  }
  if (promo.usage_limit != null && Number(promo.usage_count) >= Number(promo.usage_limit)) {
    return buildInvalidResult(orderSum, 'Лимит использования промокода исчерпан');
  }

  const minOrderSum = Math.max(0, Number(promo.min_order_sum) || 0);
  if (orderSum < minOrderSum) {
    return buildInvalidResult(orderSum, `Минимальная сумма заказа для промокода: ${Math.round(minOrderSum)} ₽`);
  }

  const discountValue = Math.max(0, Number(promo.discount_value) || 0);
  let discountAmount = 0;
  if (promo.discount_type === 'percent') {
    discountAmount = Math.round((orderSum * Math.min(100, discountValue)) / 100);
  } else {
    discountAmount = Math.round(discountValue);
  }
  discountAmount = Math.max(0, Math.min(discountAmount, Math.round(orderSum)));
  const finalPrice = Math.max(0, Math.round(orderSum - discountAmount));

  return {
    success: true,
    code: promo.code,
    discountType: promo.discount_type,
    discountAmount,
    finalPrice,
  };
}

export async function reservePromocodeUsage(client: PoolClient, code: string): Promise<boolean> {
  const normalizedCode = normalizeCode(code);
  if (!normalizedCode) return false;
  const result = await client.query(
    `UPDATE promocodes
     SET usage_count = usage_count + 1,
         updated_at = NOW()
     WHERE code = $1
       AND is_active = TRUE
       AND (starts_at IS NULL OR starts_at <= NOW())
       AND (ends_at IS NULL OR ends_at >= NOW())
       AND (usage_limit IS NULL OR usage_count < usage_limit)`,
    [normalizedCode]
  );
  return (result.rowCount ?? 0) > 0;
}
