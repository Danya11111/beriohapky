/**
 * SECURITY: admin access restricted by telegram_id. All routes require isAdmin middleware.
 */

import { Router } from 'express';
import { adminController } from '../controllers/admin.controller';
import { adminPromocodesController } from '../controllers/admin-promocodes.controller';
import { asyncHandler } from '../middlewares/async-handler';

const router = Router();

router.get('/config', asyncHandler(adminController.getConfig.bind(adminController)));
router.get('/attribution-health', asyncHandler(adminController.getAttributionHealth.bind(adminController)));
router.get('/diagnostics/source-attribution', asyncHandler(adminController.getAttributionHealth.bind(adminController)));
router.get('/users', asyncHandler(adminController.getUsers.bind(adminController)));
router.get('/forecast', asyncHandler(adminController.getForecast.bind(adminController)));
router.get('/daily-report-preview', asyncHandler(adminController.getDailyReportPreview.bind(adminController)));
router.get('/analytics/snapshot', asyncHandler(adminController.getSnapshot.bind(adminController)));
router.get('/analytics', asyncHandler(adminController.getAnalytics.bind(adminController)));
router.get('/promocodes', asyncHandler(adminPromocodesController.list.bind(adminPromocodesController)));
router.post('/promocodes', asyncHandler(adminPromocodesController.create.bind(adminPromocodesController)));
router.patch('/promocodes/:id', asyncHandler(adminPromocodesController.update.bind(adminPromocodesController)));
router.delete('/promocodes/:id', asyncHandler(adminPromocodesController.remove.bind(adminPromocodesController)));
router.get('/export/users-report', asyncHandler(adminController.exportUsersReport.bind(adminController)));
router.get('/export', asyncHandler(adminController.exportCsv.bind(adminController)));
router.get('/export-period', asyncHandler(adminController.exportPeriod.bind(adminController)));

export default router;
