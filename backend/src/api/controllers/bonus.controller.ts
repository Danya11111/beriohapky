import { Request, Response } from 'express';
import { buildSuccessResponse } from '../utils/response';
import { UnauthorizedError, ValidationError } from '../../utils/errors';
import { getLoyaltyInfoByTelegramId } from '../../services/loyalty.service';
import { productService } from '../../services/product.service';

class BonusController {
  async getBalance(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }

    const loyalty = await getLoyaltyInfoByTelegramId(telegramUser.id);
    res.json(buildSuccessResponse({ balance: loyalty.bonusBalance, loyalty }));
  }

  async calculate(_req: Request, res: Response): Promise<void> {
    const telegramUser = (_req as any).user as { id: number } | undefined;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }
    const payload = (_req.body || {}) as { subtotal?: unknown };
    const subtotal = Number(payload.subtotal ?? 0);
    if (!Number.isFinite(subtotal) || subtotal < 0) {
      throw new ValidationError('Invalid subtotal');
    }

    const loyalty = await getLoyaltyInfoByTelegramId(telegramUser.id);
    const maxToUse = Math.min(loyalty.bonusBalance, (subtotal * loyalty.maxSpendPercent) / 100);

    res.json(
      buildSuccessResponse({
        maxToUse: Math.max(0, Math.floor(maxToUse)),
        cashbackPercent: loyalty.tier.cashbackPercent,
      })
    );
  }

  /** POST /api/bonus/calculate-for-cart — считает maxToUse по корзине (исключая акционные товары). */
  async calculateForCart(req: Request, res: Response): Promise<void> {
    const telegramUser = (req as any).user as { id: number } | undefined;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }
    const payload = (req.body || {}) as { items?: Array<{ productId: number; quantity: number }> };
    const items = Array.isArray(payload.items) ? payload.items : [];
    if (items.length === 0) {
      const loyalty = await getLoyaltyInfoByTelegramId(telegramUser.id);
      res.json(
        buildSuccessResponse({
          maxToUse: 0,
          hasPromoItems: false,
          subtotalRegular: 0,
          cashbackPercent: loyalty.tier.cashbackPercent,
        })
      );
      return;
    }

    let subtotalRegular = 0;
    let hasPromoItems = false;
    for (const item of items) {
      const productId = Number(item.productId);
      const quantity = Math.max(0, Math.min(999, Number(item.quantity) || 0));
      if (!Number.isFinite(productId) || productId <= 0 || quantity <= 0) continue;
      try {
        const product = await productService.getProductById(productId);
        const price = Number(product.price) || 0;
        const oldPrice = product.old_price != null ? Number(product.old_price) : NaN;
        const isPromo = Number.isFinite(oldPrice) && oldPrice > price;
        if (isPromo) {
          hasPromoItems = true;
        } else {
          subtotalRegular += price * quantity;
        }
      } catch {
        // продукт не найден — пропускаем
      }
    }

    const loyalty = await getLoyaltyInfoByTelegramId(telegramUser.id);
    const maxByPercent = (subtotalRegular * loyalty.maxSpendPercent) / 100;
    const maxToUse = Math.max(0, Math.floor(Math.min(loyalty.bonusBalance, maxByPercent)));

    res.json(
      buildSuccessResponse({
        maxToUse,
        hasPromoItems,
        subtotalRegular,
        cashbackPercent: loyalty.tier.cashbackPercent,
      })
    );
  }
}

export const bonusController = new BonusController();
