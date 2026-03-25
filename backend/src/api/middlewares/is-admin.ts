import { Request, Response, NextFunction } from 'express';
import { config } from '../../config';
import { ForbiddenError } from '../../utils/errors';
import {
  AdminPermission,
  AdminRole,
  ADMIN_PERMISSIONS,
  getRolePermissions,
} from '../../config/admin-permissions';

type AdminAuditContext = {
  action: string;
  targetEntityType?: string;
  targetEntityId?: string | number;
  targetEntityLabel?: string;
  reason?: string;
  changeSummary?: string;
};

declare global {
  namespace Express {
    interface Request {
      adminRole?: AdminRole;
      adminPermissions?: AdminPermission[];
      hasAdminPermission?: (permission: AdminPermission) => boolean;
      requireAdminPermission?: (permission: AdminPermission) => void;
      adminAccess?: {
        catalog: boolean;
        main: boolean;
      };
      adminAudit?: AdminAuditContext;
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
  const role = entry?.role ?? 'owner';
  const permissions = getRolePermissions(role);
  (req as Request & { adminAccess: { catalog: boolean; main: boolean } }).adminAccess = {
    catalog: permissions.includes(ADMIN_PERMISSIONS.CATALOG_VIEW),
    main:
      permissions.includes(ADMIN_PERMISSIONS.DASHBOARD_VIEW) ||
      permissions.includes(ADMIN_PERMISSIONS.USERS_VIEW) ||
      permissions.includes(ADMIN_PERMISSIONS.EXPORT_VIEW),
  };
  req.adminRole = role;
  req.adminPermissions = permissions;
  req.hasAdminPermission = (permission: AdminPermission) => permissions.includes(permission);
  req.requireAdminPermission = (permission: AdminPermission) => {
    if (!permissions.includes(permission)) {
      throw new ForbiddenError(`Missing admin permission: ${permission}`);
    }
  };
  next();
}
