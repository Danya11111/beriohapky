import { Router } from 'express';
import Joi from 'joi';
import { bonusController } from '../controllers/bonus.controller';
import { asyncHandler } from '../middlewares/async-handler';
import { validateRequest } from '../middlewares/validate-request';

const router = Router();

const calculateSchema = Joi.object({
  subtotal: Joi.number().min(0).required(),
});

const calculateForCartSchema = Joi.object({
  items: Joi.array()
    .items(
      Joi.object({
        productId: Joi.number().integer().positive().required(),
        quantity: Joi.number().integer().min(1).required(),
      })
    )
    .required(),
});

router.get('/balance', asyncHandler(bonusController.getBalance.bind(bonusController)));
router.post(
  '/calculate',
  validateRequest(calculateSchema, 'body'),
  asyncHandler(bonusController.calculate.bind(bonusController))
);
router.post(
  '/calculate-for-cart',
  validateRequest(calculateForCartSchema, 'body'),
  asyncHandler(bonusController.calculateForCart.bind(bonusController))
);

export default router;
