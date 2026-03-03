import Joi from 'joi';

export const validatePromocodeSchema = Joi.object({
  code: Joi.string().trim().max(64).required(),
  subtotal: Joi.number().min(0).required(),
  deliveryCost: Joi.number().min(0).optional(),
  items: Joi.array()
    .items(
      Joi.object({
        productId: Joi.number().integer().positive(),
        price: Joi.number().min(0),
        quantity: Joi.number().integer().positive(),
        categoryName: Joi.string().trim().max(255).allow('', null),
      })
    )
    .optional(),
});
