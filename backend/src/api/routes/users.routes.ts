import { Router } from 'express';
import { usersController } from '../controllers/users.controller';
import { asyncHandler } from '../middlewares/async-handler';

const router = Router();

router.get('/me', asyncHandler(usersController.getMe.bind(usersController)));
router.patch('/me', asyncHandler(usersController.updateMe.bind(usersController)));
router.patch('/me/name', asyncHandler(usersController.updateMeName.bind(usersController)));
router.post('/me/claim-welcome-bonus', asyncHandler(usersController.claimWelcomeBonus.bind(usersController)));
router.post('/me/accept-privacy-policy', asyncHandler(usersController.acceptPrivacyPolicy.bind(usersController)));
// 152-ФЗ: права субъекта ПДн — запрос на выгрузку/удаление данных (обработка ручная)
router.post('/me/request-data-export', asyncHandler(usersController.requestDataExport.bind(usersController)));
router.post('/me/request-data-deletion', asyncHandler(usersController.requestDataDeletion.bind(usersController)));

export default router;
