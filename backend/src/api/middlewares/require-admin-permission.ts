import { Request, Response, NextFunction } from 'express';
import { AdminPermission } from '../../config/admin-permissions';
import { ForbiddenError } from '../../utils/errors';

export function requireAdminPermission(permission: AdminPermission) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const hasPermission = req.hasAdminPermission?.(permission) ?? false;
    if (!hasPermission) {
      return next(new ForbiddenError(`Missing admin permission: ${permission}`));
    }
    next();
  };
}

export function requireAnyAdminPermission(permissions: AdminPermission[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const hasPermission = permissions.some((permission) => req.hasAdminPermission?.(permission));
    if (!hasPermission) {
      return next(new ForbiddenError(`Missing admin permissions: ${permissions.join(', ')}`));
    }
    next();
  };
}
