import { db } from '../database/connection';
import { logger } from '../utils/logger';

type CleanupStatus = {
  lastCleanupAt: string | null;
  lastCleanupDeleted: number;
  lastCleanupFailedAt: string | null;
  lastCleanupError: string | null;
};

const cleanupStatus: CleanupStatus = {
  lastCleanupAt: null,
  lastCleanupDeleted: 0,
  lastCleanupFailedAt: null,
  lastCleanupError: null,
};

/**
 * Periodic cleanup for attribution pending records.
 * Keeps table small and reduces repeated checks on stale rows.
 */
export async function cleanupAttributionPending(): Promise<void> {
  try {
    const result = await db.query<{ deleted: string }>(
      `WITH deleted AS (
         DELETE FROM telegram_start_payloads
         WHERE
           (consumed_at IS NOT NULL AND consumed_at < NOW() - INTERVAL '30 days')
           OR
           (consumed_at IS NULL AND expires_at < NOW() - INTERVAL '30 days')
         RETURNING 1
       )
       SELECT COUNT(*)::text AS deleted FROM deleted`
    );
    const deleted = parseInt(result.rows[0]?.deleted ?? '0', 10) || 0;
    cleanupStatus.lastCleanupAt = new Date().toISOString();
    cleanupStatus.lastCleanupDeleted = deleted;
    cleanupStatus.lastCleanupError = null;
    logger.info('attribution_pending_cleanup', {
      status: 'attribution_pending_cleanup',
      deleted,
    });
  } catch (error) {
    cleanupStatus.lastCleanupFailedAt = new Date().toISOString();
    cleanupStatus.lastCleanupError = error instanceof Error ? error.message : String(error);
    logger.warn('attribution_pending_cleanup_failed', {
      status: 'attribution_pending_cleanup_failed',
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

export function getAttributionPendingCleanupStatus(): CleanupStatus {
  return { ...cleanupStatus };
}
