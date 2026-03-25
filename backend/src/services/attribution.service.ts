import { db } from '../database/connection';
import { config } from '../config';
import { logger } from '../utils/logger';

const SOURCE_MAX_LEN = 50;
const PENDING_TTL_DAYS = 30;

export type SourceCandidateOrigin = 'signed' | 'body' | 'query' | 'pending' | 'none';

export function normalizeSourceCode(raw: string | null | undefined): string | null {
  const normalized = String(raw || '')
    .trim()
    .slice(0, SOURCE_MAX_LEN)
    .replace(/[^a-z0-9_-]/gi, '_')
    .toLowerCase();
  return normalized || null;
}

export function isAttributionPayload(raw: string | null | undefined): boolean {
  const normalized = normalizeSourceCode(raw);
  if (!normalized) return false;
  return !normalized.startsWith('support');
}

export function resolveSourceCandidate(params: {
  signedStartParam?: string | null;
  bodyStartParam?: string | null;
  queryStartParam?: string | null;
  pendingSource?: string | null;
}): { source: string | null; origin: SourceCandidateOrigin } {
  const signed = normalizeSourceCode(params.signedStartParam);
  const body = normalizeSourceCode(params.bodyStartParam);
  const query = normalizeSourceCode(params.queryStartParam);
  const pending = normalizeSourceCode(params.pendingSource);

  if (signed) return { source: signed, origin: 'signed' };
  if (body) return { source: body, origin: 'body' };
  if (query) return { source: query, origin: 'query' };
  if (pending) return { source: pending, origin: 'pending' };
  return { source: null, origin: 'none' };
}

export async function upsertPendingSource(params: {
  telegramId: number | string;
  sourceCode: string;
  origin?: string;
}): Promise<boolean> {
  const telegramId = Number(params.telegramId);
  const sourceCode = normalizeSourceCode(params.sourceCode);
  const origin = (params.origin || 'deeplink_start').trim().slice(0, 32) || 'deeplink_start';
  if (!Number.isFinite(telegramId) || !sourceCode) {
    return false;
  }

  try {
    const result = await db.query(
      `INSERT INTO telegram_start_payloads (telegram_id, source_code, origin, expires_at, consumed_at)
       VALUES ($1, $2, $3, NOW() + ($4 || ' days')::interval, NULL)
       ON CONFLICT (telegram_id)
       DO UPDATE SET
         source_code = EXCLUDED.source_code,
         origin = EXCLUDED.origin,
         created_at = NOW(),
         expires_at = EXCLUDED.expires_at,
         consumed_at = NULL`,
      [telegramId, sourceCode, origin, String(PENDING_TTL_DAYS)]
    );
    logger.info('pending_persisted', {
      status: 'pending_persisted',
      telegram_id: telegramId,
      source_code: sourceCode,
      origin,
      db: `${config.database.host}:${config.database.port}/${config.database.database}`,
      changes: result.rowCount ?? 0,
    });
    return true;
  } catch (error) {
    logger.error('pending_persist_failed', {
      status: 'pending_persist_failed',
      telegram_id: telegramId,
      source_code: sourceCode,
      origin,
      db: `${config.database.host}:${config.database.port}/${config.database.database}`,
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
