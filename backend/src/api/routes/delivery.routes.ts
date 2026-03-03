import { Router } from 'express';
import { deliveryController } from '../controllers/delivery.controller';
import { asyncHandler } from '../middlewares/async-handler';
import { validateRequest } from '../middlewares/validate-request';
import { emptyQuerySchema } from '../validation/common.schema';
import { calculateDeliverySchema } from '../validation/delivery.schema';

const router = Router();

router.get(
  '/rules',
  validateRequest(emptyQuerySchema, 'query'),
  asyncHandler(deliveryController.getRules.bind(deliveryController))
);
router.post(
  '/calculate',
  validateRequest(calculateDeliverySchema, 'body'),
  asyncHandler(deliveryController.calculate.bind(deliveryController))
);

export default router;
