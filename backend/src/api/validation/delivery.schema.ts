import Joi from 'joi';

export const calculateDeliverySchema = Joi.object({
  mode: Joi.string().valid('delivery', 'pickup').allow(null).optional(),
  city: Joi.string().trim().max(255).allow('', null).optional(),
  deliveryDate: Joi.string().trim().pattern(/^\d{4}-\d{2}-\d{2}$/).allow('', null).optional(),
  deliveryTime: Joi.string().trim().max(20).allow('', null).optional(),
  deliveryAsReady: Joi.boolean().optional(),
  deliveryTimeType: Joi.string().valid('exact', 'approximate', 'night').allow(null).optional(),
});
