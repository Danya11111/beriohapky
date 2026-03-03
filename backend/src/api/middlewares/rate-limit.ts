import { NextFunction, Request, Response } from 'express';
import { getRedisClient, cache } from '../../database/redis';
import { logger } from '../../utils/logger';
import { TooManyRequestsError } from '../../utils/errors';

interface RateLimitOptions {
  keyPrefix: string;
  limit: number;
  windowSeconds: number;
}

async function increment(key: string, windowSeconds: number): Promise<number> {
  try {
    const client = await getRedisClient();
    const tx = client.multi();
    tx.incr(key);
    tx.expire(key, windowSeconds);
    const execResult = await tx.exec();
    const count = execResult && Array.isArray(execResult) ? (execResult[0] as number) : 0;
    return count ?? 0;
  } catch {
    const current = (await cache.get<number>(key)) ?? 0;
    const next = current + 1;
    await cache.set(key, next, windowSeconds);
    return next;
  }
}

/** When Redis is down we fail-open: allow the request to avoid taking the API down.
 * РИСК: при недоступности Redis rate limit не применяется — возможен брутфорс/злоупотребление.
 * Причина: доступность API важнее; мониторинг Redis и алерты обязательны в production. */
function buildLimiter({ keyPrefix, limit, windowSeconds }: RateLimitOptions) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    if (process.env.DISABLE_RATE_LIMIT === 'true') {
      if (process.env.NODE_ENV === 'production') {
        logger.warn('Rate limit is disabled in production — risk of abuse/flood');
      }
      return next();
    }
    const userKey = req.user?.id ? `user:${req.user.id}` : '';
    const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${userKey || ipKey}`;

    try {
      const count = await increment(key, windowSeconds);
      if (count > limit) {
        throw new TooManyRequestsError('Rate limit exceeded');
      }
      next();
    } catch (err) {
      if (err instanceof TooManyRequestsError) return next(err);
      logger.warn('Rate limit Redis unavailable, allowing request (fail-open)', {
        key,
        error: err instanceof Error ? err.message : String(err),
      });
      next();
    }
  };
}

export const authRateLimiter = buildLimiter({
  keyPrefix: 'rl:auth',
  limit: 20,
  windowSeconds: 60,
});

export const readRateLimiter = buildLimiter({
  keyPrefix: 'rl:read',
  limit: 120,
  windowSeconds: 60,
});

export const writeRateLimiter = buildLimiter({
  keyPrefix: 'rl:write',
  limit: 60,
  windowSeconds: 60,
});

/** Admin panel: stricter limit to prevent abuse. */
export const adminRateLimiter = buildLimiter({
  keyPrefix: 'rl:admin',
  limit: 100,
  windowSeconds: 60,
});
