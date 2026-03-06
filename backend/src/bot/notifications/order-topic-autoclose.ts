import { logger } from '../../utils/logger';

let started = false;

export function startOrderTopicAutoCloseScheduler(): void {
  if (started) return;
  started = true;

  logger.info('Order topic auto-close disabled: persistent client topics enabled');
}
