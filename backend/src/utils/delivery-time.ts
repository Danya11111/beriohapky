/**
 * Delivery time helpers — thin wrapper over delivery-calculation.service.
 * Backend-only; timezone-safe (Europe/Moscow).
 */

import {
  calculateDeliveryContext,
  validateDeliveryDateTime as validateDeliveryDateTimeService,
} from '../services/delivery-calculation.service';

const MOSCOW_TZ = 'Europe/Moscow';

/** Текущая дата в Москве в формате YYYY-MM-DD */
export function getTodayMoscow(): string {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: MOSCOW_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  return f.format(new Date());
}

/** Текущий час (0–23) в Москве */
export function getCurrentHourMoscow(): number {
  const f = new Intl.DateTimeFormat('ru-RU', { timeZone: MOSCOW_TZ, hour: '2-digit', hour12: false });
  return parseInt(f.format(new Date()), 10);
}

/** Завтра в Москве YYYY-MM-DD */
export function getTomorrowMoscow(): string {
  const now = new Date();
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: MOSCOW_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return f.format(tomorrow);
}

/** Earliest delivery (date, time) in Moscow. Delegates to delivery-calculation service. */
export function getEarliestDeliveryMoscow(): {
  afterHours: boolean;
  earliestDate: string;
  earliestTime: string;
} {
  const ctx = calculateDeliveryContext({});
  return {
    afterHours: ctx.isAfterHours,
    earliestDate: ctx.earliestDeliveryDate,
    earliestTime: ctx.earliestDeliveryTime,
  };
}

/** Validate delivery date/time against backend-calculated earliest. */
export function validateDeliveryDateTime(
  deliveryDate: string,
  deliveryTime: string | undefined,
  deliveryAsReady: boolean,
  deliveryTimeType?: 'exact' | 'approximate' | 'night' | null,
  mode?: 'delivery' | 'pickup'
): { valid: boolean; message?: string; earliestDeliveryDateTime?: string } {
  return validateDeliveryDateTimeService(deliveryDate, deliveryTime, deliveryAsReady, deliveryTimeType, mode);
}
