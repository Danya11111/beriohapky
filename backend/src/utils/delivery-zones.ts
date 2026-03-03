/**
 * Delivery zones — delegates to domain/delivery-rules.
 * Normalize city (trim, lowercase), support aliases, unknown city → OTHER (requiresManagerApproval).
 * Unknown city does NOT silently mean free delivery: OTHER zone has requiresManagerApproval = true.
 */

import {
  getDeliveryZonesForApi,
  matchZoneByCity,
} from '../domain/delivery-rules';

/** Cost in RUB for zone. Unknown city → OTHER zone (priceRub 0, requiresManagerApproval). */
export function getDeliveryCostByZoneName(zoneOrCity: string | undefined | null): number {
  const zone = matchZoneByCity(zoneOrCity);
  return zone.priceRub;
}

/** Zones for API/UI: name, priceLabel, priceRub, requiresManagerApproval. */
export function getDeliveryZones(): Array<{ name: string; price: string; priceRub: number }> {
  return getDeliveryZonesForApi().map((z) => ({
    name: z.name,
    price: z.priceLabel,
    priceRub: z.priceRub,
  }));
}

export { matchZoneByCity } from '../domain/delivery-rules';
