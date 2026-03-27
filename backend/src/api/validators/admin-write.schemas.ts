import Joi from 'joi';

const positiveInt = Joi.number().integer().min(1);
const nonNegativeInt = Joi.number().integer().min(0);

const compositionRowSchema = Joi.object({
  name: Joi.string().trim().min(1).max(120).required(),
  quantity: positiveInt.required(),
});

export const adminCategoryCreateSchema = Joi.object({
  name: Joi.string().trim().min(1).max(120).required(),
  slug: Joi.string().trim().max(180).optional(),
  parent_id: positiveInt.allow(null).optional(),
  sort_order: nonNegativeInt.optional(),
  is_active: Joi.boolean().optional(),
  product_ids: Joi.array().items(positiveInt).max(500).optional(),
  product_order_ids: Joi.array().items(positiveInt).max(500).optional(),
});

export const adminCategoryUpdateSchema = Joi.object({
  name: Joi.string().trim().min(1).max(120).optional(),
  slug: Joi.string().trim().max(180).allow('').optional(),
  parent_id: positiveInt.allow(null).optional(),
  sort_order: nonNegativeInt.optional(),
  is_active: Joi.boolean().optional(),
  product_ids: Joi.array().items(positiveInt).max(500).optional(),
  product_order_ids: Joi.array().items(positiveInt).max(500).optional(),
});

export const adminDeleteWithReasonSchema = Joi.object({
  reason: Joi.string().trim().max(500).allow('').optional(),
});

export const adminReorderSchema = Joi.object({
  items: Joi.array()
    .items(
      Joi.object({
        id: positiveInt.required(),
        sort_order: nonNegativeInt.required(),
      })
    )
    .min(1)
    .max(1000)
    .required(),
});

export const adminProductCreateSchema = Joi.object({
  category_id: positiveInt.allow(null).optional(),
  name: Joi.string().trim().min(1).max(200).required(),
  description: Joi.string().allow('').max(3000).optional(),
  price: Joi.number().min(0).required(),
  old_price: Joi.number().min(0).allow(null).optional(),
  cost_price: Joi.number().min(0).allow(null).optional(),
  images: Joi.array().items(Joi.string().trim().min(1).max(1024)).min(1).max(20).required(),
  in_stock: Joi.boolean().optional(),
  is_hit: Joi.boolean().optional(),
  sort_order: nonNegativeInt.optional(),
  is_active: Joi.boolean().optional(),
  composition: Joi.array().items(compositionRowSchema).max(50).optional(),
  stock_quantity: nonNegativeInt.allow(null).optional(),
});

export const adminProductUpdateSchema = Joi.object({
  category_id: positiveInt.allow(null).optional(),
  name: Joi.string().trim().min(1).max(200).optional(),
  description: Joi.string().allow('').max(3000).optional(),
  price: Joi.number().min(0).optional(),
  old_price: Joi.number().min(0).allow(null).optional(),
  cost_price: Joi.number().min(0).allow(null).optional(),
  images: Joi.array().items(Joi.string().trim().min(1).max(1024)).min(1).max(20).optional(),
  in_stock: Joi.boolean().optional(),
  is_hit: Joi.boolean().optional(),
  sort_order: nonNegativeInt.optional(),
  is_active: Joi.boolean().optional(),
  composition: Joi.array().items(compositionRowSchema).max(50).optional(),
  stock_quantity: nonNegativeInt.allow(null).optional(),
}).min(1);

export const adminProductStatusUpdateSchema = Joi.object({
  is_active: Joi.boolean().optional(),
  in_stock: Joi.boolean().optional(),
}).min(1);

export const adminUploadProductImageSchema = Joi.object({
  fileName: Joi.string().trim().min(1).max(255).required(),
  contentType: Joi.string().valid('image/jpeg', 'image/png', 'image/webp').required(),
  dataBase64: Joi.string().trim().min(1).max(12 * 1024 * 1024).required(),
});

export const adminPromocodeCreateSchema = Joi.object({
  code: Joi.string().trim().min(1).max(64).required(),
  description: Joi.string().allow('').max(512).optional(),
  discountType: Joi.string().valid('percent', 'fixed').required(),
  discountValue: Joi.number().min(0.01).required(),
  minOrderSum: Joi.number().min(0).optional(),
  usageLimit: positiveInt.allow(null).optional(),
  startsAt: Joi.date().iso().allow(null, '').optional(),
  endsAt: Joi.date().iso().allow(null, '').optional(),
  isActive: Joi.boolean().optional(),
});

export const adminPromocodeUpdateSchema = Joi.object({
  code: Joi.string().trim().min(1).max(64).optional(),
  description: Joi.string().allow('').max(512).optional(),
  discountType: Joi.string().valid('percent', 'fixed').optional(),
  discountValue: Joi.number().min(0.01).optional(),
  minOrderSum: Joi.number().min(0).optional(),
  usageLimit: positiveInt.allow(null).optional(),
  startsAt: Joi.date().iso().allow(null, '').optional(),
  endsAt: Joi.date().iso().allow(null, '').optional(),
  isActive: Joi.boolean().optional(),
}).min(1);

