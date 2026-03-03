/**
 * Unified delivery rules — single source of truth.
 * All delivery-related constants and zone definitions in one place.
 * Timezone-safe, backend-only; no frontend date logic.
 */

import { customerData } from '../config/customer-data';

// ——— Constants ———
export const DELIVERY_TIMEZONE = 'Europe/Moscow';

/** Working window: 09:00–21:00 Moscow */
export const WORKING_HOURS = {
  startHour: 9,
  startMinute: 0,
  endHour: 21,
  endMinute: 0,
} as const;

/** Minimum lead time from now to delivery (minutes) — for "approximate" (2h windows) mode */
export const MIN_LEAD_TIME_MINUTES = 120;

/** Minimum lead time for "exact time" delivery (minutes) */
export const MIN_LEAD_TIME_MINUTES_EXACT = 60;

/** Slot duration for time picker (minutes) */
export const SLOT_DURATION_MINUTES = 15;

/** Extra cost in RUB for exact-time delivery (within working hours) */
export const EXACT_TIME_EXTRA_COST_RUB = 400;

/** Extra cost in RUB for after-hours delivery */
export const AFTER_HOURS_EXTRA_COST_RUB = 500;

/** If order is placed at or after this time (MSK), earliest delivery is next day from 10:00 */
export const LATE_ORDER_CUTOFF = { hour: 21, minute: 1 } as const;

/** Next day after late order: delivery not before this time (MSK) */
export const NEXT_DAY_AFTER_LATE_START = '10:00';

/** Delivery time type: exact (+400 ₽), night 21:00–09:00 (+500 ₽), or approximate 2h window (no extra) */
export type DeliveryTimeType = 'exact' | 'approximate' | 'night';

/** Display strings (from customer-data, for API responses) */
export const DELIVERY_DISPLAY = {
  workingHours: customerData.delivery.workingHours,
  afterHoursStart: customerData.delivery.afterHoursStart,
  afterHoursFee: customerData.delivery.afterHoursFee,
  avgTime: customerData.delivery.avgTime,
} as const;

// ——— Zone type ———
export interface DeliveryZoneRule {
  /** Primary name (display) */
  name: string;
  /** Price label for UI */
  priceLabel: string;
  /** Cost in RUB (0 = free for that zone) */
  priceRub: number;
  /** Aliases for matching (normalized: lowercase, trimmed). Include primary name normalized. */
  aliases: string[];
  /** If true, order requires manager approval (e.g. "Другие районы", unknown city) */
  requiresManagerApproval: boolean;
}

function normalizeForMatch(s: string): string {
  return s.trim().toLowerCase();
}

// ——— Build zones from customer-data + aliases ———
const RAW_ZONES = customerData.delivery.zones as Array<{
  name: string;
  price: string;
  priceRub?: number;
}>;

/** Name of the zone used for unknown/other cities (exposed for zoneType detection). */
export const OTHER_ZONE_NAME = 'Другие районы';

/** Internal: OTHER zone for unknown cities — never free delivery by default; manager sets cost */
const OTHER_ZONE: DeliveryZoneRule = {
  name: OTHER_ZONE_NAME,
  priceLabel: 'по договоренности с менеджером',
  priceRub: 0,
  aliases: ['другие районы', 'other', 'прочее', 'не указан'],
  requiresManagerApproval: true,
};

/** All delivery zone rules with aliases. "Другие районы" has requiresManagerApproval = true. */
export const DELIVERY_ZONES: DeliveryZoneRule[] = [
  ...RAW_ZONES.map((z) => {
    const name = String(z.name).trim();
    const normalized = normalizeForMatch(name);
    const priceRub = Number.isFinite(Number(z.priceRub)) ? Math.max(0, Number(z.priceRub)) : 0;
    const isOther = normalized === 'другие районы';
    return {
      name,
      priceLabel: String(z.price ?? '').trim() || (priceRub === 0 ? 'бесплатно' : `${priceRub} ₽`),
      priceRub,
      aliases: [normalized],
      requiresManagerApproval: isOther,
    };
  }),
];

/** Zones list for API (getDeliveryRules). OTHER is implied for unknown city. */
export function getDeliveryZonesForApi(): Array<{
  name: string;
  priceLabel: string;
  priceRub: number;
  requiresManagerApproval: boolean;
}> {
  return DELIVERY_ZONES.map((z) => ({
    name: z.name,
    priceLabel: z.priceLabel,
    priceRub: z.priceRub,
    requiresManagerApproval: z.requiresManagerApproval,
  }));
}

/** Find zone by city name. Normalizes and checks name + aliases. Unknown city → OTHER (requiresManagerApproval). */
export function matchZoneByCity(city: string | undefined | null): DeliveryZoneRule {
  const normalized = normalizeForMatch(city ?? '');
  if (!normalized) return OTHER_ZONE;

  for (const zone of DELIVERY_ZONES) {
    if (zone.aliases.some((a) => a === normalized)) return zone;
    if (normalizeForMatch(zone.name) === normalized) return zone;
  }
  return OTHER_ZONE;
}
