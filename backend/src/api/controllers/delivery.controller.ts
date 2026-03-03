import { Request, Response } from 'express';
import { buildSuccessResponse } from '../utils/response';
import {
  DELIVERY_TIMEZONE,
  WORKING_HOURS,
  MIN_LEAD_TIME_MINUTES,
  MIN_LEAD_TIME_MINUTES_EXACT,
  SLOT_DURATION_MINUTES,
  EXACT_TIME_EXTRA_COST_RUB,
  AFTER_HOURS_EXTRA_COST_RUB,
  getDeliveryZonesForApi,
  DELIVERY_DISPLAY,
} from '../../domain/delivery-rules';
import { calculateDeliveryContext } from '../../services/delivery-calculation.service';

class DeliveryController {
  /** GET /api/delivery/rules — public delivery rules (no auth required for checkout UI). */
  async getRules(_req: Request, res: Response): Promise<void> {
    const zones = getDeliveryZonesForApi();
    res.json(
      buildSuccessResponse({
        timezone: DELIVERY_TIMEZONE,
        workingHours: {
          start: `${String(WORKING_HOURS.startHour).padStart(2, '0')}:${String(WORKING_HOURS.startMinute).padStart(2, '0')}`,
          end: `${String(WORKING_HOURS.endHour).padStart(2, '0')}:${String(WORKING_HOURS.endMinute).padStart(2, '0')}`,
        },
        minLeadTimeMinutes: MIN_LEAD_TIME_MINUTES,
        minLeadTimeMinutesExact: MIN_LEAD_TIME_MINUTES_EXACT,
        slotDurationMinutes: SLOT_DURATION_MINUTES,
        exactTimeExtraCostRub: EXACT_TIME_EXTRA_COST_RUB,
        afterHoursExtraCostRub: AFTER_HOURS_EXTRA_COST_RUB,
        zones,
        display: DELIVERY_DISPLAY,
      })
    );
  }

  /** POST /api/delivery/calculate — calculate delivery context (earliest, slots, costs, explanation). */
  async calculate(req: Request, res: Response): Promise<void> {
    const body = req.body || {};
    const mode: 'delivery' | 'pickup' = body.mode === 'pickup' ? 'pickup' : 'delivery';
    const input = {
      mode,
      city: body.city ?? null,
      deliveryDate: body.deliveryDate ?? null,
      deliveryTime: body.deliveryTime ?? null,
      deliveryAsReady: Boolean(body.deliveryAsReady),
      deliveryTimeType: body.deliveryTimeType ?? null,
    };
    const result = calculateDeliveryContext(input);
    res.json(buildSuccessResponse(result));
  }
}

export const deliveryController = new DeliveryController();
