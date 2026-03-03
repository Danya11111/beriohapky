import { Request, Response } from 'express';
import { buildSuccessResponse } from '../utils/response';
import { validatePromocode } from '../../services/promo.service';

class PromocodeController {
  async validate(req: Request, res: Response): Promise<void> {
    const { code, subtotal, deliveryCost, items: rawItems } = req.body as {
      code: string;
      subtotal: number;
      deliveryCost?: number;
      items?: Array<{ productId: number; price: number; quantity: number; categoryName?: string | null }>;
    };
    const items = rawItems?.map(({ categoryName, ...rest }) => ({
      ...rest,
      categoryName: categoryName ?? undefined,
    }));
    const result = await validatePromocode(code, { code, subtotal, deliveryCost, items });
    res.json(
      buildSuccessResponse({
        success: result.success,
        discountAmount: result.discountAmount,
        finalPrice: result.finalPrice,
        reason: result.reason,
        code: result.code,
        discountType: result.discountType,
      })
    );
  }
}

export const promocodeController = new PromocodeController();
