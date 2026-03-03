/**
 * Backend-only delivery context calculation.
 * Single source of truth: earliest delivery, slots, costs, after-hours, validation.
 * All times in Europe/Moscow; no frontend date logic.
 */

import {
  DELIVERY_TIMEZONE,
  WORKING_HOURS,
  MIN_LEAD_TIME_MINUTES,
  MIN_LEAD_TIME_MINUTES_EXACT,
  SLOT_DURATION_MINUTES,
  EXACT_TIME_EXTRA_COST_RUB,
  AFTER_HOURS_EXTRA_COST_RUB,
  LATE_ORDER_CUTOFF,
  NEXT_DAY_AFTER_LATE_START,
  DELIVERY_DISPLAY,
  OTHER_ZONE_NAME,
  matchZoneByCity,
  type DeliveryZoneRule,
  type DeliveryTimeType,
} from '../domain/delivery-rules';

const MOSCOW_OFFSET = '+03:00';
const TZ_LABEL = ' (МСК)';

/** Format YYYY-MM-DD as DD.MM.YYYY for UI messages */
function formatDateDisplay(ymd: string): string {
  if (!ymd || ymd.length < 10) return ymd;
  return `${ymd.slice(8, 10)}.${ymd.slice(5, 7)}.${ymd.slice(0, 4)}`;
}

/** Current date YYYY-MM-DD in Moscow */
function getTodayMoscow(): string {
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: DELIVERY_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return f.format(new Date());
}

/** Tomorrow YYYY-MM-DD in Moscow */
function getTomorrowMoscow(): string {
  const now = new Date();
  const f = new Intl.DateTimeFormat('en-CA', {
    timeZone: DELIVERY_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return f.format(tomorrow);
}

/** Current hour (0–23) in Moscow */
function getCurrentHourMoscow(): number {
  const f = new Intl.DateTimeFormat('ru-RU', {
    timeZone: DELIVERY_TIMEZONE,
    hour: '2-digit',
    hour12: false,
  });
  return parseInt(f.format(new Date()), 10);
}

/** Current minute (0–59) in Moscow */
function getCurrentMinuteMoscow(): number {
  const f = new Intl.DateTimeFormat('ru-RU', {
    timeZone: DELIVERY_TIMEZONE,
    minute: '2-digit',
    hour12: false,
  });
  return parseInt(f.format(new Date()), 10);
}

/** Whether we are outside working hours (>= 21:00 or < 09:00 Moscow) */
function isCurrentlyAfterHours(): boolean {
  const h = getCurrentHourMoscow();
  return h >= WORKING_HOURS.endHour || h < WORKING_HOURS.startHour;
}

/** Order placed at or after 21:01 MSK → delivery only next day from 10:00 */
function isOrderPlacedAfterLateCutoff(): boolean {
  const h = getCurrentHourMoscow();
  const m = getCurrentMinuteMoscow();
  return h > LATE_ORDER_CUTOFF.hour || (h === LATE_ORDER_CUTOFF.hour && m >= LATE_ORDER_CUTOFF.minute);
}

/** Earliest delivery date and time in Moscow (YYYY-MM-DD, HH:MM). */
function getEarliestDeliveryMoscow(options?: {
  leadMinutes?: number;
  useLateOrderRule?: boolean;
}): { date: string; time: string } {
  const leadMinutes = options?.leadMinutes ?? MIN_LEAD_TIME_MINUTES;
  const useLateOrderRule = options?.useLateOrderRule ?? false;
  const hour = getCurrentHourMoscow();
  const minute = getCurrentMinuteMoscow();
  const today = getTodayMoscow();
  const tomorrow = getTomorrowMoscow();

  if (useLateOrderRule && isOrderPlacedAfterLateCutoff()) {
    return { date: tomorrow, time: NEXT_DAY_AFTER_LATE_START };
  }
  if (hour >= WORKING_HOURS.endHour) {
    return { date: tomorrow, time: NEXT_DAY_AFTER_LATE_START };
  }
  if (hour < WORKING_HOURS.startHour) {
    return { date: today, time: '09:00' };
  }
  const totalMinutes = hour * 60 + minute;
  const minDeliveryMinutes = totalMinutes + leadMinutes;
  const slotMinutes = Math.ceil(minDeliveryMinutes / SLOT_DURATION_MINUTES) * SLOT_DURATION_MINUTES;
  let deliveryMinutes = slotMinutes;
  let deliveryDate = today;
  if (deliveryMinutes >= 24 * 60) {
    deliveryMinutes -= 24 * 60;
    deliveryDate = tomorrow;
  }
  const h = Math.floor(deliveryMinutes / 60);
  const m = deliveryMinutes % 60;
  const time = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  if (h < WORKING_HOURS.startHour) {
    return { date: deliveryDate, time: '09:00' };
  }
  return { date: deliveryDate, time };
}

/** 2-hour windows for "approximate" delivery: 09:00–11:00, 11:00–13:00, … 19:00–21:00 */
const APPROXIMATE_WINDOWS = [
  { from: '09:00', to: '11:00', fromMinutes: 9 * 60 },
  { from: '11:00', to: '13:00', fromMinutes: 11 * 60 },
  { from: '13:00', to: '15:00', fromMinutes: 13 * 60 },
  { from: '15:00', to: '17:00', fromMinutes: 15 * 60 },
  { from: '17:00', to: '19:00', fromMinutes: 17 * 60 },
  { from: '19:00', to: '21:00', fromMinutes: 19 * 60 },
] as const;

function getApproximateWindowLabels(): string[] {
  return APPROXIMATE_WINDOWS.map((w) => `${w.from}–${w.to}`);
}

/**
 * Для «в районе двух часов»: окно доступно только если его начало ещё не наступило (start >= текущее время).
 * Пример: 15:20 → окно 15:00–17:00 уже не подходит (15:20 > 15:00), первое подходящее 17:00–19:00 → раннее 17:00.
 * Delivery time validation is backend-only.
 */
function getEarliestDeliveryMoscowForApproximate(options?: { useLateOrderRule?: boolean }): {
  date: string;
  time: string;
} {
  const useLateOrderRule = options?.useLateOrderRule ?? false;
  const hour = getCurrentHourMoscow();
  const minute = getCurrentMinuteMoscow();
  const today = getTodayMoscow();
  const tomorrow = getTomorrowMoscow();

  if (useLateOrderRule && isOrderPlacedAfterLateCutoff()) {
    return { date: tomorrow, time: NEXT_DAY_AFTER_LATE_START };
  }
  if (hour >= WORKING_HOURS.endHour) {
    return { date: tomorrow, time: NEXT_DAY_AFTER_LATE_START };
  }
  if (hour < WORKING_HOURS.startHour) {
    return { date: today, time: '09:00' };
  }

  const totalMinutes = hour * 60 + minute;
  const firstWindow = APPROXIMATE_WINDOWS.find((w) => w.fromMinutes >= totalMinutes);
  if (firstWindow) {
    return { date: today, time: firstWindow.from };
  }
  return { date: tomorrow, time: NEXT_DAY_AFTER_LATE_START };
}

/** Build ISO datetime string for Moscow: YYYY-MM-DDTHH:MM:00+03:00 */
function toMoscowISO(date: string, time: string): string {
  const [h, m] = time.slice(0, 5).split(':').map(Number);
  const safeH = Number.isFinite(h) ? h : 9;
  const safeM = Number.isFinite(m) ? m : 0;
  return `${date}T${String(safeH).padStart(2, '0')}:${String(safeM).padStart(2, '0')}:00${MOSCOW_OFFSET}`;
}

/** Check if time string (HH:MM) is after hours (>= 21:00 or < 09:00) */
function isTimeAfterHours(timeStr: string): boolean {
  const [h, m] = timeStr.trim().slice(0, 5).split(':').map(Number);
  const minutes = (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  const endMinutes = WORKING_HOURS.endHour * 60 + WORKING_HOURS.endMinute; // 21:00
  const startMinutes = WORKING_HOURS.startHour * 60 + WORKING_HOURS.startMinute; // 09:00
  return minutes >= endMinutes || minutes < startMinutes;
}

/** Generate time slots HH:MM for a day (working hours, step SLOT_DURATION_MINUTES) */
function getTimeSlotsForDay(): string[] {
  const slots: string[] = [];
  const start = WORKING_HOURS.startHour * 60 + WORKING_HOURS.startMinute;
  const end = WORKING_HOURS.endHour * 60 + WORKING_HOURS.endMinute;
  for (let m = start; m < end; m += SLOT_DURATION_MINUTES) {
    const h = Math.floor(m / 60);
    const min = m % 60;
    slots.push(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`);
  }
  return slots;
}

/** Night window: 21:00–23:45 (evening) and 00:00–08:45 (morning). */
const NIGHT_EVENING_START = 21 * 60;
const NIGHT_EVENING_END = 24 * 60;
const NIGHT_MORNING_END = 9 * 60;

/** Earliest delivery for "night" type (21:00–09:00, +500 ₽). */
function getEarliestNightDelivery(): { date: string; time: string } {
  const hour = getCurrentHourMoscow();
  const minute = getCurrentMinuteMoscow();
  const today = getTodayMoscow();
  const tomorrow = getTomorrowMoscow();
  const totalMinutes = hour * 60 + minute;

  if (isOrderPlacedAfterLateCutoff()) {
    return { date: tomorrow, time: '21:00' };
  }
  if (hour >= 21) {
    const minDelivery = totalMinutes + MIN_LEAD_TIME_MINUTES_EXACT;
    const slotMinutes = Math.ceil(minDelivery / SLOT_DURATION_MINUTES) * SLOT_DURATION_MINUTES;
    if (slotMinutes < NIGHT_EVENING_END) {
      const h = Math.floor(slotMinutes / 60);
      const m = slotMinutes % 60;
      return { date: today, time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` };
    }
    return { date: tomorrow, time: '00:00' };
  }
  if (hour < 9) {
    const minDelivery = totalMinutes + MIN_LEAD_TIME_MINUTES_EXACT;
    const slotMinutes = Math.ceil(minDelivery / SLOT_DURATION_MINUTES) * SLOT_DURATION_MINUTES;
    if (slotMinutes < NIGHT_MORNING_END) {
      const h = Math.floor(slotMinutes / 60);
      const m = slotMinutes % 60;
      return { date: today, time: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` };
    }
    return { date: today, time: '09:00' };
  }
  return { date: today, time: '21:00' };
}

/** Night slots for a date: evening 21:00–23:45; for не сегодня — также morning 00:00–08:45. */
function getNightSlotsForDate(
  date: string,
  isFirstDate: boolean,
  earliestDate: string,
  earliestMinutes: number,
  todayDate: string
): string[] {
  const evening: string[] = [];
  for (let m = NIGHT_EVENING_START; m < NIGHT_EVENING_END; m += SLOT_DURATION_MINUTES) {
    const h = Math.floor(m / 60);
    const min = m % 60;
    evening.push(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`);
  }
  const morning: string[] = [];
  for (let m = 0; m < NIGHT_MORNING_END; m += SLOT_DURATION_MINUTES) {
    const h = Math.floor(m / 60);
    const min = m % 60;
    morning.push(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`);
  }
  const isToday = date === todayDate;
  const fullSlots = isToday ? evening : [...morning, ...evening];
  if (!isFirstDate || date !== earliestDate) {
    return fullSlots;
  }
  const filteredEvening = evening.filter((s) => {
    const [h, min] = s.split(':').map(Number);
    return h * 60 + min >= earliestMinutes;
  });
  const filteredMorning = morning.filter((s) => {
    const [h, min] = s.split(':').map(Number);
    return h * 60 + min >= earliestMinutes;
  });
  if (earliestMinutes >= NIGHT_EVENING_START) return filteredEvening;
  if (earliestMinutes < NIGHT_MORNING_END) return isToday ? filteredEvening : [...filteredMorning, ...evening];
  return isToday ? filteredEvening : [...morning, ...filteredEvening];
}

export interface CalculateDeliveryContextInput {
  /** Mode: delivery (default) or pickup (самовывоз). */
  mode?: 'delivery' | 'pickup';
  /** City for delivery (for zone/cost). Optional for pickup. */
  city?: string | null;
  /** Requested delivery date YYYY-MM-DD (Moscow). If not set, only context for "earliest" is returned. */
  deliveryDate?: string | null;
  /** Requested delivery time HH:MM or window "HH:MM–HH:MM" for approximate. If not set with deliveryDate, no after-hours check for request. */
  deliveryTime?: string | null;
  /** If true, no date/time validation; explanation reflects "по готовности". */
  deliveryAsReady?: boolean;
  /** 'exact' = single slot +400 ₽, min 1h; 'approximate' = 2h windows, no extra, min 2h. After-hours always exact +500. */
  deliveryTimeType?: DeliveryTimeType | null;
}

export interface CalculateDeliveryContextResult {
  /** Earliest allowed delivery moment (ISO 8601, Moscow). */
  earliestDeliveryDateTime: string;
  /** Earliest date YYYY-MM-DD (for UI). */
  earliestDeliveryDate: string;
  /** Earliest time HH:MM (for UI). */
  earliestDeliveryTime: string;
  /** Today's date in Moscow YYYY-MM-DD (for UI labels e.g. "Сегодня"). */
  todayDate: string;
  /** Tomorrow's date in Moscow YYYY-MM-DD (for UI labels e.g. "Завтра"). */
  tomorrowDate: string;
  /** Whether current moment is after hours (orders go to next day 09:00). */
  isAfterHours: boolean;
  /** Allowed time slots per day: for the next 7 days, slots that are >= earliest for that day. */
  allowedTimeSlots: Array<{ date: string; slots: string[] }>;
  /** Resolved zone name (for snapshot). */
  zoneName: string;
  /** 'unknown' = OTHER/UNKNOWN zone (cost 0, requiresManagerApproval); 'known' = from config. */
  zoneType: 'known' | 'unknown';
  /** Delivery zone cost (RUB). */
  deliveryCostRub: number;
  /** Extra cost for after-hours delivery (RUB). 0 if not after-hours. */
  extraCostRub: number;
  /** Extra cost for exact-time delivery within working hours (RUB). 0 if approximate or after-hours. */
  exactTimeExtraRub: number;
  /** For approximate mode: allowed 2h windows per day (e.g. "14:00–16:00"). Same dates as allowedTimeSlots. */
  allowedApproximateWindows: Array<{ date: string; windows: string[] }>;
  /** Whether this zone/request requires manager approval. */
  requiresManagerApproval: boolean;
  /** Resolved delivery time type for snapshot. */
  deliveryTimeType: DeliveryTimeType | null;
  /** Short explanation for UI (banner/text). */
  explanationText: string;
  /** Display strings (workingHours, afterHoursFee, etc.). */
  display: typeof DELIVERY_DISPLAY;
}

/** Parse deliveryTime: single "HH:MM" or window "HH:MM–HH:MM". For after-hours we only care about single time. */
function isRequestedTimeAfterHours(deliveryTime: string | null | undefined): boolean {
  if (!deliveryTime?.trim()) return false;
  const t = deliveryTime.trim();
  const single = t.slice(0, 5);
  if (t.length <= 5 || !t.includes('–')) {
    return isTimeAfterHours(single);
  }
  return false;
}

export function calculateDeliveryContext(input: CalculateDeliveryContextInput): CalculateDeliveryContextResult {
  const { city, deliveryDate, deliveryTime, deliveryTimeType } = input;
  const mode: 'delivery' | 'pickup' = input.mode ?? 'delivery';
  const isPickup = mode === 'pickup';

  // Pickup: date+time only (no exact/night/approximate modes). Minimal lead time = exact (1h).
  const effectiveTimeType: DeliveryTimeType | null = isPickup ? 'exact' : (deliveryTimeType ?? null);
  const zone: DeliveryZoneRule = isPickup
    ? { name: 'Самовывоз', priceLabel: '0 ₽', priceRub: 0, aliases: [], requiresManagerApproval: false }
    : matchZoneByCity(city);
  const isExact = effectiveTimeType === 'exact';
  const isApproximate = effectiveTimeType === 'approximate';
  const isNight = effectiveTimeType === 'night';
  const useLateOrderRule = true;
  const leadMinutes = isExact ? MIN_LEAD_TIME_MINUTES_EXACT : MIN_LEAD_TIME_MINUTES;
  const earliest =
    isNight
      ? getEarliestNightDelivery()
      : isApproximate
        ? getEarliestDeliveryMoscowForApproximate({ useLateOrderRule })
        : getEarliestDeliveryMoscow({ leadMinutes, useLateOrderRule });
  const afterHours = isCurrentlyAfterHours();
  const earliestDeliveryDateTime = toMoscowISO(earliest.date, earliest.time);

  const [earliestEh, earliestEm] = earliest.time.split(':').map(Number);
  const earliestMinutes = (earliestEh ?? 0) * 60 + (earliestEm ?? 0);
  const nowMinutes = getCurrentHourMoscow() * 60 + getCurrentMinuteMoscow();

  // Allowed slots: exact = 15-min; approximate = 2h windows; night = 21:00–08:45
  const allowedTimeSlots: Array<{ date: string; slots: string[] }> = [];
  const allowedApproximateWindows: Array<{ date: string; windows: string[] }> = [];
  const allSlots = getTimeSlotsForDay();
  const allWindowLabels = getApproximateWindowLabels();
  let startDate = earliest.date;
  for (let d = 0; d < 7; d++) {
    const date = addDaysToDate(startDate, d);
    if (isNight) {
      const todayDate = getTodayMoscow();
      const slots = getNightSlotsForDate(date, date === earliest.date, earliest.date, earliestMinutes, todayDate);
      if (slots.length) {
        allowedTimeSlots.push({ date, slots });
        allowedApproximateWindows.push({ date, windows: [] });
      }
    } else if (isApproximate) {
      // Delivery time validation is backend-only.
      const windows =
        date === getTodayMoscow()
          ? APPROXIMATE_WINDOWS.filter((w) => w.fromMinutes >= nowMinutes).map((w) => `${w.from}–${w.to}`)
          : [...allWindowLabels];
      allowedTimeSlots.push({ date, slots: windows });
      allowedApproximateWindows.push({ date, windows });
    } else {
      let slots = allSlots;
      if (date === earliest.date) {
        slots = allSlots.filter((s) => {
          const [h, m] = s.split(':').map(Number);
          return h * 60 + m >= earliestMinutes;
        });
      }
      allowedTimeSlots.push({ date, slots });
      allowedApproximateWindows.push({ date, windows: [] });
    }
  }

  // Pickup has no extra fees (no exact fee / after-hours delivery fee).
  const requestedAfterHours =
    !isPickup && !!deliveryDate && !!deliveryTime && (isNight || isRequestedTimeAfterHours(deliveryTime));
  const exactTimeExtraRub = !isPickup && isExact && !requestedAfterHours ? EXACT_TIME_EXTRA_COST_RUB : 0;
  const afterHoursExtra = !isPickup && requestedAfterHours ? AFTER_HOURS_EXTRA_COST_RUB : 0;
  const extraCostRub = afterHoursExtra + exactTimeExtraRub;

  const explanationParts: string[] = [];
  if (afterHours || (useLateOrderRule && isOrderPlacedAfterLateCutoff())) {
    explanationParts.push(
      `По московскому времени сейчас доступна доставка не раньше ${formatDateDisplay(earliest.date)} в ${earliest.time}${TZ_LABEL}. Выберите эту дату и время или позже.`
    );
  }
  if (isExact && exactTimeExtraRub > 0) {
    explanationParts.push(`Доплата за точное время доставки: ${EXACT_TIME_EXTRA_COST_RUB} ₽.`);
  }
  if (isNight) {
    explanationParts.push(
      `Ночная доставка (21:00–09:00 МСК): доплата ${DELIVERY_DISPLAY.afterHoursFee}. Укажите удобное время в этом интервале.`
    );
  }
  if (requestedAfterHours) {
    explanationParts.push(
      `Доставка вне рабочих часов (после ${DELIVERY_DISPLAY.afterHoursStart} МСК): доплата ${DELIVERY_DISPLAY.afterHoursFee}. Менеджер свяжется и подтвердит возможность доставки — заказ не отменяется.`
    );
  }
  if (!isPickup && zone.requiresManagerApproval) {
    explanationParts.push(
      `Доставка в зону «${zone.name}» — по договорённости с менеджером. Стоимость и время уточнят после оформления.`
    );
  }
  const explanationText = explanationParts.length > 0 ? explanationParts.join(' ') : '';
  const zoneType: 'known' | 'unknown' = zone.name === OTHER_ZONE_NAME ? 'unknown' : 'known';

  return {
    earliestDeliveryDateTime,
    earliestDeliveryDate: earliest.date,
    earliestDeliveryTime: earliest.time,
    todayDate: getTodayMoscow(),
    tomorrowDate: getTomorrowMoscow(),
    isAfterHours: afterHours,
    allowedTimeSlots,
    zoneName: zone.name,
    zoneType,
    deliveryCostRub: isPickup ? 0 : zone.priceRub,
    extraCostRub,
    exactTimeExtraRub,
    allowedApproximateWindows,
    requiresManagerApproval: isPickup ? false : (zone.requiresManagerApproval || requestedAfterHours),
    explanationText,
    display: DELIVERY_DISPLAY,
    // Pickup has no delivery time modes in UI.
    deliveryTimeType: isPickup ? null : (deliveryTimeType ?? null),
  };
}

function addDaysToDate(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const date = new Date(y, (m ?? 1) - 1, (d ?? 1));
  date.setDate(date.getDate() + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Validate that requested delivery date/time is allowed.
 * Delivery time validation is backend-only.
 * Date and time are always required (no "по готовности").
 */
export function validateDeliveryDateTime(
  deliveryDate: string,
  deliveryTime: string | undefined,
  _deliveryAsReady: boolean,
  deliveryTimeType?: DeliveryTimeType | null,
  mode?: 'delivery' | 'pickup'
): { valid: boolean; message?: string; earliestDeliveryDateTime?: string } {
  const isPickup = mode === 'pickup';
  const kindLabel = isPickup ? 'самовывоз' : 'доставка';
  if (!deliveryDate?.trim()) {
    return isPickup ? { valid: false, message: 'Укажите дату самовывоза.' } : { valid: true };
  }
  if (isPickup && (!deliveryTime || !deliveryTime.trim())) {
    return { valid: false, message: 'Укажите примерное время самовывоза.' };
  }

  const effectiveTimeType: DeliveryTimeType | null = isPickup ? 'exact' : (deliveryTimeType ?? null);
  const isExact = effectiveTimeType === 'exact';
  const isNight = effectiveTimeType === 'night';
  const isApproximate = effectiveTimeType === 'approximate';
  const leadMinutes = isExact ? MIN_LEAD_TIME_MINUTES_EXACT : MIN_LEAD_TIME_MINUTES;
  const earliest = isNight
    ? getEarliestNightDelivery()
    : isApproximate
      ? getEarliestDeliveryMoscowForApproximate({ useLateOrderRule: true })
      : getEarliestDeliveryMoscow({ leadMinutes, useLateOrderRule: true });
  const earliestDeliveryDate = earliest.date;
  const earliestDeliveryTime = earliest.time;
  const earliestDeliveryDateTime = toMoscowISO(earliestDeliveryDate, earliestDeliveryTime);

  if (deliveryDate < earliestDeliveryDate) {
    return {
      valid: false,
      message: `Выбранная дата раньше доступной. Первый доступный ${kindLabel} по московскому времени: ${formatDateDisplay(earliestDeliveryDate)} в ${earliestDeliveryTime} МСК. Выберите эту дату или позже.`,
      earliestDeliveryDateTime,
    };
  }
  if (deliveryDate === earliestDeliveryDate && deliveryTime?.trim()) {
    const t = deliveryTime.trim();
    let requestedStartMinutes: number;
    if (t.includes('–')) {
      const fromPart = t.split('–')[0]?.trim().slice(0, 5) ?? '';
      const [dh, dm] = fromPart.split(':').map(Number);
      requestedStartMinutes = (Number.isFinite(dh) ? dh : 0) * 60 + (Number.isFinite(dm) ? dm : 0);
    } else {
      const [dh, dm] = t.slice(0, 5).split(':').map(Number);
      requestedStartMinutes = (Number.isFinite(dh) ? dh : 0) * 60 + (Number.isFinite(dm) ? dm : 0);
    }
    const [eh, em] = earliestDeliveryTime.split(':').map(Number);
    const earliestMin = (eh ?? 0) * 60 + (em ?? 0);
    if (requestedStartMinutes < earliestMin) {
      return {
        valid: false,
        message: `Выбранное время раньше доступного. Минимальное время по московскому времени: ${earliestDeliveryTime} МСК. Выберите это время или позже.`,
        earliestDeliveryDateTime,
      };
    }
  }
  return { valid: true };
}
