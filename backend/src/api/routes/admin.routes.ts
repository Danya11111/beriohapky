/**
 * SECURITY: admin access restricted by telegram_id. All routes require isAdmin middleware.
 */

import { Router } from 'express';
import { adminController } from '../controllers/admin.controller';
import { adminPromocodesController } from '../controllers/admin-promocodes.controller';
import { asyncHandler } from '../middlewares/async-handler';
import { requireAdminPermission, requireAnyAdminPermission } from '../middlewares/require-admin-permission';
import { ADMIN_PERMISSIONS } from '../../config/admin-permissions';
import { validateRequest } from '../middlewares/validate-request';
import {
  adminDeleteWithReasonSchema,
  adminPromocodeCreateSchema,
  adminPromocodeUpdateSchema,
} from '../validators/admin-write.schemas';

const router = Router();

router.get('/config', asyncHandler(adminController.getConfig.bind(adminController)));
router.get('/attribution-health', requireAdminPermission(ADMIN_PERMISSIONS.AUDIT_VIEW), asyncHandler(adminController.getAttributionHealth.bind(adminController)));
router.get('/diagnostics/source-attribution', requireAdminPermission(ADMIN_PERMISSIONS.AUDIT_VIEW), asyncHandler(adminController.getAttributionHealth.bind(adminController)));
router.get('/users', requireAdminPermission(ADMIN_PERMISSIONS.USERS_VIEW), asyncHandler(adminController.getUsers.bind(adminController)));
router.get('/users/:id', requireAdminPermission(ADMIN_PERMISSIONS.USERS_VIEW), asyncHandler(adminController.getUserDetails.bind(adminController)));
router.get('/forecast', requireAdminPermission(ADMIN_PERMISSIONS.FORECAST_VIEW), asyncHandler(adminController.getForecast.bind(adminController)));
router.get('/daily-report-preview', requireAdminPermission(ADMIN_PERMISSIONS.DASHBOARD_VIEW), asyncHandler(adminController.getDailyReportPreview.bind(adminController)));
router.get('/analytics/snapshot', requireAdminPermission(ADMIN_PERMISSIONS.DASHBOARD_VIEW), asyncHandler(adminController.getSnapshot.bind(adminController)));
router.get('/analytics', requireAdminPermission(ADMIN_PERMISSIONS.DASHBOARD_VIEW), asyncHandler(adminController.getAnalytics.bind(adminController)));
router.get('/audit-log', requireAdminPermission(ADMIN_PERMISSIONS.AUDIT_VIEW), asyncHandler(adminController.getAuditLog.bind(adminController)));
router.get('/promocodes', requireAdminPermission(ADMIN_PERMISSIONS.PROMOCODES_VIEW), asyncHandler(adminPromocodesController.list.bind(adminPromocodesController)));
router.post('/promocodes', requireAdminPermission(ADMIN_PERMISSIONS.PROMOCODES_CREATE), validateRequest(adminPromocodeCreateSchema), asyncHandler(adminPromocodesController.create.bind(adminPromocodesController)));
router.patch('/promocodes/:id', requireAdminPermission(ADMIN_PERMISSIONS.PROMOCODES_UPDATE), validateRequest(adminPromocodeUpdateSchema), asyncHandler(adminPromocodesController.update.bind(adminPromocodesController)));
router.delete('/promocodes/:id', requireAdminPermission(ADMIN_PERMISSIONS.PROMOCODES_DELETE), validateRequest(adminDeleteWithReasonSchema), asyncHandler(adminPromocodesController.remove.bind(adminPromocodesController)));
router.get('/export/users-report', requireAnyAdminPermission([ADMIN_PERMISSIONS.USERS_EXPORT_CSV, ADMIN_PERMISSIONS.USERS_EXPORT_XLSX]), asyncHandler(adminController.exportUsersReport.bind(adminController)));
router.get('/export', requireAdminPermission(ADMIN_PERMISSIONS.EXPORT_CSV), asyncHandler(adminController.exportCsv.bind(adminController)));
router.get('/export-period', requireAnyAdminPermission([ADMIN_PERMISSIONS.EXPORT_CSV, ADMIN_PERMISSIONS.EXPORT_XLSX]), asyncHandler(adminController.exportPeriod.bind(adminController)));

export default router;
