/**
 * Сервис промокодов Floria. Source of truth — Floria, промокоды не хранятся вручную в БД.
 */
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

export async function validatePromocode(
  code: string,
  input: ValidatePromocodeInput
): Promise<ValidatePromocodeResult> {
  const subtotal = Math.max(0, Number(input.subtotal) || 0);
  const deliveryCost = Math.max(0, Number(input.deliveryCost) || 0);
  const orderSum = subtotal + deliveryCost;
  return { success: false, discountAmount: 0, finalPrice: orderSum, reason: 'Промокоды временно отключены' };
}
