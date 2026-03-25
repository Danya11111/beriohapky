import { Request, Response, NextFunction } from 'express';
import { logger } from '../../utils/logger';
import { db } from '../../database/connection';

/** Mask IP to /24 (e.g. 192.168.1.100 -> 192.168.1.0). CHANGE: no PII, no query values. */
function maskIpV24(ip: string | undefined): string {
  if (!ip || typeof ip !== 'string') return '(unknown)';
  const trimmed = ip.trim();
  const v4 = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(trimmed);
  if (v4) return `${v4[1]}.0`;
  const forwarded = trimmed.split(',')[0].trim();
  const fv4 = /^(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/.exec(forwarded);
  if (fv4) return `${fv4[1]}.0`;
  return '(masked)';
}

/**
 * CHANGE: enhanced audit — path, method, query keys only (no values), telegram_id, role, ip /24.
 * No PII and no query values logged.
 */
export function adminAuditLog(req: Request, _res: Response, next: NextFunction): void {
  const user = req.user as { id?: number } | undefined;
  const telegramId = user?.id;
  const path = req.path;
  const method = req.method;
  const queryKeys = req.query ? Object.keys(req.query).sort() : [];
  const role = (req as Request & { adminRole?: string }).adminRole;
  const ip = req.ip || req.headers['x-forwarded-for'] || req.headers['x-real-ip'];
  const ipMasked = maskIpV24(typeof ip === 'string' ? ip : Array.isArray(ip) ? ip[0] : undefined);
  logger.info('Admin access', {
    path,
    method,
    queryKeys: queryKeys.length ? queryKeys : undefined,
    telegramId,
    role,
    ipMasked,
  });
  const startedAt = Date.now();
  _res.on('finish', () => {
    const logPayload = {
      path,
      method,
      telegramId,
      role,
      action: req.adminAudit?.action,
      targetEntityType: req.adminAudit?.targetEntityType,
      targetEntityId: req.adminAudit?.targetEntityId,
      targetEntityLabel: req.adminAudit?.targetEntityLabel,
      reason: req.adminAudit?.reason,
      changeSummary: req.adminAudit?.changeSummary,
      statusCode: _res.statusCode,
      result: _res.statusCode >= 400 ? 'failure' : 'success',
      durationMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    };
    logger.info('Admin action result', logPayload);
    void db.query(
      `INSERT INTO admin_action_logs
      (admin_telegram_id, admin_role, method, path, action_type, entity_type, entity_id, entity_label, reason, change_summary, status, status_code, duration_ms)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        telegramId ?? null,
        role ?? null,
        method,
        path,
        req.adminAudit?.action ?? null,
        req.adminAudit?.targetEntityType ?? null,
        req.adminAudit?.targetEntityId != null ? String(req.adminAudit.targetEntityId) : null,
        req.adminAudit?.targetEntityLabel ?? null,
        req.adminAudit?.reason ?? null,
        req.adminAudit?.changeSummary ?? null,
        _res.statusCode >= 400 ? 'failure' : 'success',
        _res.statusCode,
        Date.now() - startedAt,
      ]
    ).catch((error) => {
      logger.warn('Failed to persist admin action log', {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  });
  next();
}
