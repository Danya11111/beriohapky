import { Request, Response, NextFunction } from 'express';
import { config } from '../../config';
import { ForbiddenError } from '../../utils/errors';

export type AdminRole = 'owner' | 'manager' | 'viewer';

declare global {
  namespace Express {
    interface Request {
      adminRole?: AdminRole;
      adminAccess?: {
        catalog: boolean;
        main: boolean;
      };
    }
  }
}

/**
 * SECURITY: admin access restricted by telegram_id.
 * Use only after telegramAuthMiddleware (req.user must be set).
 * CHANGE: sets req.adminRole for audit and export XLSX guard (owner only).
 */
export function isAdmin(req: Request, _res: Response, next: NextFunction): void {
  const user = req.user as { id?: number } | undefined;
  const telegramId = user?.id;
  if (telegramId == null) {
    return next(new ForbiddenError('Admin access requires Telegram auth'));
  }

  const idStr = String(telegramId);
  const entry = config.admin.roles.find((r) => String(telegramId) === String(r.id));
  const hasAdminAccess = config.admin.telegramIds.some((id) => String(id) === idStr);
  if (!hasAdminAccess && !entry) {
    return next(new ForbiddenError('Access denied'));
  }
  (req as Request & { adminAccess: { catalog: boolean; main: boolean } }).adminAccess = {
    catalog: true,
    main: true,
  };

  (req as Request & { adminRole: AdminRole }).adminRole = entry?.role ?? 'owner';
  next();
}
