import { Router } from 'express';
import { promocodeController } from '../controllers/promocode.controller';
import { asyncHandler } from '../middlewares/async-handler';
import { validateRequest } from '../middlewares/validate-request';
import { validatePromocodeSchema } from '../validation/promocode.schema';
import { readRateLimiter } from '../middlewares/rate-limit';
import { telegramAuthMiddleware } from '../middlewares/telegram-auth';

const router = Router();

router.post(
  '/validate',
  readRateLimiter,
  telegramAuthMiddleware,
  validateRequest(validatePromocodeSchema, 'body'),
  asyncHandler(promocodeController.validate.bind(promocodeController))
);

export default router;
