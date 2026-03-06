/**
 * Orders API: orchestration only. Business rules (delivery, promo, loyalty) live in services.
 * SECURITY: IDOR protection — list/getById/uploadReceipt/cancel use only req.user (telegram_id); no access by raw id from query.
 * Discount is never taken from frontend — always re-validated on create.
 */
import { Request, Response } from 'express';
import { config } from '../../config';
import { buildSuccessResponse } from '../utils/response';
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from '../../utils/errors';
import { db } from '../../database/connection';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../../utils/constants';
import { notifyManagerPaymentReceipt, notifyManagerPaymentRequest } from '../../bot/notifications';
import { logger } from '../../utils/logger';
import { getLoyaltyInfoByTelegramId } from '../../services/loyalty.service';
import { productService } from '../../services/product.service';
import { normalizePhone } from '../../utils/phone';
import { validateDeliveryDateTime, getTodayMoscow } from '../../utils/delivery-time';
import { calculateDeliveryContext } from '../../services/delivery-calculation.service';
import { guardTestOrderCreate, guardTestOrderRollback } from '../../utils/test-order-guard';
import { reservePromocodeUsage, validatePromocode } from '../../services/promo.service';
import { decrypt, encrypt, piiSearchHash } from '../../services/crypto.service';

/** Normalize delivery time for DB TIME column: "11:00-13:00" -> "11:00", "09:00" -> "09:00". */
function deliveryTimeForDb(timeStr: string | null | undefined): string | null {
  const t = timeStr?.trim();
  if (!t) return null;
  const single = t.includes('-') ? t.split('-')[0].trim() : t;
  return /^\d{1,2}:\d{2}(:\d{2})?$/.test(single) ? single.slice(0, 5) : null;
}

interface CreateOrderPayload {
  customer: {
    name?: string;
    phone: string;
    email?: string | null;
  };
  delivery: {
    type: 'delivery' | 'pickup';
    address?: {
      city: string;
      street: string;
      house: string;
      apartment?: string;
      postalCode?: string;
    };
    pickupPointId?: number | null;
    date: string;
    time?: string;
    deliveryTimeType?: 'exact' | 'approximate' | 'night' | null;
  };
  recipient?: {
    name?: string;
    phone?: string;
  };
  cardText?: string | null;
  comment?: string;
  paymentType: string;
  useBonuses?: boolean;
  promocode?: string | null;
  items: Array<{
    productId: number;
    productName: string;
    price: number;
    quantity: number;
    image?: string | null;
  }>;
}

const generateOrderNumber = (): string => {
  const timestamp = Date.now().toString(36).toUpperCase();
  const randomPart = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `CHV-${timestamp}-${randomPart}`;
};

/** Форматирует состав для Posiflora: убирает сырой JSON, оставляет читаемый текст (например "Розы, 11 шт."). */
function formatCompositionForPosiflora(composition: string | null | undefined): string {
  if (!composition || typeof composition !== 'string') return '';
  const s = composition.trim();
  if (!s) return '';
  if (s.startsWith('[') || s.startsWith('{')) {
    try {
      const parsed = JSON.parse(s) as unknown;
      if (Array.isArray(parsed) && parsed.length > 0) {
        const parts = parsed
          .map((entry: { sostav?: string; kolichestvo?: number }) => {
            const name = entry?.sostav ?? '';
            const qty = entry?.kolichestvo;
            return qty != null ? `${name}, ${qty} шт.` : name;
          })
          .filter(Boolean);
        return parts.join('; ');
      }
    } catch {
      return '';
    }
    return '';
  }
  return s.length > 300 ? s.slice(0, 297) + '...' : s;
}

/**
 * Delivery correctness hardening (fix summary):
 * - STEP 1: City required for delivery; empty/whitespace rejected (controller + schema + Posiflora guard).
 * - STEP 2: Default city fallback when saved address has no city (frontend; config.delivery.city).
 * - STEP 3: Zone type exposed (zoneType known/unknown); unknown = 0 rub + requiresManagerApproval.
 * - STEP 4: After-hours hard block: requested time >= 21:00 → extraCostRub 500 + requiresManagerApproval; else reject.
 * - STEP 5–6: Min lead time always enforced in validateDeliveryDateTime (Moscow); earliestDeliveryDateTime returned.
 * - STEP 7: Posiflora payload validated (city, costs vs snapshot, after-hours flags) before send; no silent normalization.
 * - STEP 8: Banner uses backend explanationText only; explicit date/time in UI.
 */
class OrdersController {
  async create(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }

    // 152-ФЗ: без согласия на обработку ПДн заказ оформлять нельзя.
    const consentRow = await db.query(
      `SELECT privacy_policy_accepted_at FROM users WHERE telegram_id = $1`,
      [telegramUser.id]
    );
    if (!consentRow.rows[0]?.privacy_policy_accepted_at) {
      throw new ForbiddenError(
        'Для оформления заказа необходимо принять политику конфиденциальности. Откройте раздел «Профиль» или перезапустите приложение.'
      );
    }

    const payload = req.body as CreateOrderPayload;
    if (!payload?.items?.length) {
      throw new ValidationError('Order items are required');
    }
    if (payload.paymentType !== 'card_requisites' && payload.paymentType !== 'sbp_qr') {
      (payload as CreateOrderPayload).paymentType = 'sbp_qr';
    }

    if (payload.delivery?.type === 'delivery') {
      const city = payload.delivery.address?.city;
      if (city == null || typeof city !== 'string' || !String(city).trim()) {
        throw new ValidationError('Город доставки обязателен. Укажите район или город.');
      }
      const hasDate = payload.delivery.date != null && String(payload.delivery.date).trim() !== '';
      const hasTime = payload.delivery.time != null && String(payload.delivery.time).trim() !== '';
      if (!hasDate || !hasTime) {
        throw new ValidationError('Укажите дату и время доставки. Доставка «по готовности» недоступна.');
      }
    }
    if (payload.delivery?.type === 'pickup') {
      const hasDate = payload.delivery.date != null && String(payload.delivery.date).trim() !== '';
      const hasTime = payload.delivery.time != null && String(payload.delivery.time).trim() !== '';
      if (!hasDate || !hasTime) {
        throw new ValidationError('Укажите дату и примерное время самовывоза.');
      }
    }

    // Safety: reject test order creation before any further validation (so tests get 403 reliably)
    guardTestOrderCreate(payload.comment);

    const deliveryValidation = validateDeliveryDateTime(
      payload.delivery?.date ?? '',
      payload.delivery?.time?.trim() || undefined,
      false,
      payload.delivery?.deliveryTimeType ?? undefined,
      payload.delivery?.type === 'pickup' ? 'pickup' : 'delivery'
    );
    if (!deliveryValidation.valid) {
      throw new ValidationError(deliveryValidation.message ?? 'Недопустимая дата или время доставки.');
    }

    // Нормализованные значения: необязательные поля подставляем из customer или дефолты
    const customerName = payload.customer?.name?.trim() || 'Клиент';
    const customerPhone = payload.customer?.phone?.trim() ?? '';
    const recipientName = payload.recipient?.name?.trim() || customerName;
    const recipientPhone = payload.recipient?.phone?.trim() || customerPhone;
    const cardTextValue = (payload.cardText != null && String(payload.cardText).trim() !== '')
      ? String(payload.cardText).trim()
      : null;

    const client = await db.connect();
    try {
      await client.query('BEGIN');
      // created_at храним в UTC (TIMESTAMPTZ), чтобы при отправке в Posiflora не было двойного сдвига +3ч.
      await client.query("SET time zone 'UTC'");

      const productIds = payload.items
        .map((item) => item.productId)
        .filter((id) => Number.isFinite(id));

      if (!productIds.length) {
        throw new ValidationError('Order items are invalid');
      }

      const phoneNorm = normalizePhone(customerPhone);
      const userResult = await client.query(
        `INSERT INTO users (telegram_id, telegram_username, name, phone, email, phone_search_hash, email_search_hash, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
         ON CONFLICT (telegram_id)
         DO UPDATE SET
           telegram_username = EXCLUDED.telegram_username,
           name = EXCLUDED.name,
           phone = EXCLUDED.phone,
           email = EXCLUDED.email,
           phone_search_hash = EXCLUDED.phone_search_hash,
           email_search_hash = EXCLUDED.email_search_hash,
           updated_at = NOW()
         RETURNING id, bonus_balance`,
        [
          telegramUser.id,
          telegramUser.username || null,
          encrypt(customerName),
          encrypt(phoneNorm || null),
          encrypt(payload.customer.email || null),
          piiSearchHash('phone', phoneNorm),
          piiSearchHash('email', payload.customer.email ?? ''),
        ]
      );

      const userId = userResult.rows[0]?.id as number | undefined;
      if (!userId) {
        throw new ValidationError('Unable to create user');
      }
      const userBonusBalance = Number(userResult.rows[0]?.bonus_balance || 0);
      const existingPosifloraCustomerId = null;

      // Источник трафика: из users.source или start_param из initData
      const userSourceRow = await client.query<{ source: string | null }>(
        'SELECT source FROM users WHERE id = $1',
        [userId]
      );
      let orderSource = userSourceRow.rows[0]?.source ?? null;
      const startParam = (telegramUser as { start_param?: string })?.start_param;
      if (!orderSource && startParam) {
        orderSource = startParam;
        await client.query(
          'UPDATE users SET source = $1, updated_at = NOW() WHERE id = $2 AND source IS NULL',
          [startParam, userId]
        );
      }
      if (!orderSource) orderSource = 'telegram_bot';

      // Resolve product data from Floria параллельно (ускоряет оформление)
      const uniqueIds = [...new Set(productIds)];
      const productById = new Map<number, Awaited<ReturnType<typeof productService.getProductById>>>();
      const productResults = await Promise.all(
        uniqueIds.map(async (id) => {
          try {
            return await productService.getProductById(id);
          } catch {
            throw new NotFoundError(`Product not found: ${id}`);
          }
        })
      );
      for (const product of productResults) {
        productById.set(product.id, product);
      }

      const normalizedItems = payload.items.map((item) => {
        const product = productById.get(item.productId);
        if (!product) {
          throw new NotFoundError(`Product not found: ${item.productId}`);
        }
        if (product.in_stock === false) {
          throw new ValidationError(`Product is out of stock: ${product.name || item.productId}`);
        }

        const price = Number(product.price);
        if (!Number.isFinite(price) || price <= 0) {
          throw new ValidationError(`Invalid product price: ${product.name || item.productId}`);
        }

        const imagesArray: string[] = Array.isArray(product.images) ? product.images : [];
        const productImage = imagesArray.find((x) => typeof x === 'string' && x.length > 0) || null;
        const oldPrice = product.old_price != null ? Number(product.old_price) : NaN;
        const isPromo = Number.isFinite(oldPrice) && oldPrice > price;

        return {
          productId: item.productId,
          productName: String(product.name || item.productName || `Товар ${item.productId}`),
          categoryName: product.category_name ?? null,
          price,
          quantity: item.quantity,
          total: price * item.quantity,
          isPromo,
          productImage,
          composition: product.description ?? null,
        };
      });

      // SECURITY: never trust client price/promocode — subtotal, delivery, discount computed server-side; validatePromocode called on create.
      const subtotal = normalizedItems.reduce((sum, item) => sum + item.total, 0);
      const subtotalRegular = normalizedItems.reduce(
        (sum, item) => sum + (item.isPromo ? 0 : item.total),
        0
      );
      const deliveryContext =
        payload.delivery.type === 'delivery'
          ? calculateDeliveryContext({
              city: payload.delivery.address?.city,
              deliveryDate: payload.delivery.date || null,
              deliveryTime: payload.delivery.time?.trim() || null,
              deliveryAsReady: false,
              deliveryTimeType: payload.delivery.deliveryTimeType ?? null,
            })
          : {
              zoneName: '',
              zoneType: 'known' as const,
              deliveryCostRub: 0,
              extraCostRub: 0,
              exactTimeExtraRub: 0,
              allowedApproximateWindows: [],
              requiresManagerApproval: false,
              earliestDeliveryDateTime: '',
              explanationText: '',
              deliveryTimeType: null as 'exact' | 'approximate' | 'night' | null,
            };

      // STEP 4: After-hours hard blocking — impossible to create after-hours delivery without extra cost + approval.
      if (payload.delivery?.type === 'delivery' && payload.delivery?.date && payload.delivery?.time?.trim()) {
        const timeStr = payload.delivery.time.trim().slice(0, 5);
        const [h, m] = timeStr.split(':').map(Number);
        const minutes = (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
        const afterHoursStart = 21 * 60;
        const afterHoursEnd = 9 * 60;
        const isRequestedAfterHours = minutes >= afterHoursStart || minutes < afterHoursEnd;
        if (isRequestedAfterHours) {
          if (deliveryContext.extraCostRub !== 500) {
            throw new ValidationError(
              'Доставка вне рабочих часов (после 21:00 или до 09:00 МСК) требует доплату 500 ₽. Повторите выбор даты и времени.'
            );
          }
          if (!deliveryContext.requiresManagerApproval) {
            throw new ValidationError(
              'Доставка вне рабочих часов требует согласования с менеджером. Повторите выбор даты и времени.'
            );
          }
        }
      }
      const deliveryCost = payload.delivery.type === 'delivery' ? deliveryContext.deliveryCostRub : 0;
      const deliveryExtraCost = payload.delivery.type === 'delivery' ? deliveryContext.extraCostRub : 0;
      const requiresManagerApproval = payload.delivery.type === 'delivery' ? deliveryContext.requiresManagerApproval : false;
      const deliveryTotal = deliveryCost + deliveryExtraCost;
      // Сервисный сбор 10% от стоимости заказа (доставка не входит)
      const serviceFee = Math.round(subtotal * 10) / 100;

      // Delivery snapshot: conditions at order creation (do not recalculate later)
      const isDelivery = payload.delivery.type === 'delivery';
      const deliverySnapshot = isDelivery
        ? {
            zoneName: deliveryContext.zoneName,
            costRub: Math.round(deliveryCost),
            extraCostRub: Math.round(deliveryExtraCost),
            isAfterHours: deliveryExtraCost > 0,
            requiresManagerApproval,
            earliestDatetime: deliveryContext.earliestDeliveryDateTime || null,
            requestedDatetime:
              payload.delivery.date && payload.delivery.time?.trim()
                ? `${payload.delivery.date}T${payload.delivery.time.trim().slice(0, 5)}:00+03:00`
                : null,
            calculationReason: deliveryContext.explanationText || null,
            deliveryTimeType: deliveryContext.deliveryTimeType ?? null,
          }
        : null;

      const loyalty = await getLoyaltyInfoByTelegramId(telegramUser.id);
      // Бонусы распространяются только на товары (не на доставку); нельзя тратить на акционные товары
      const maxToUseByPercent = (subtotalRegular * loyalty.maxSpendPercent) / 100;
      const maxToUse = Math.max(0, Math.floor(Math.min(userBonusBalance, maxToUseByPercent)));
      const bonusUsed = payload.useBonuses ? maxToUse : 0;

      // Discount is never taken from frontend: we always re-validate with current subtotal/delivery.
      let promocodeCode: string | null = null;
      let promocodeDiscountType: string | null = null;
      let promocodeDiscountAmount: number = 0;
      let totalBeforePromo = subtotal + serviceFee + deliveryTotal - bonusUsed;
      if (config.admin.modules.promocodes && payload.promocode && String(payload.promocode).trim()) {
        const promoResult = await validatePromocode(String(payload.promocode).trim(), {
          code: String(payload.promocode).trim(),
          subtotal: subtotal + serviceFee,
          deliveryCost: deliveryTotal,
          items: normalizedItems.map((i) => ({
            productId: i.productId,
            price: i.price,
            quantity: i.quantity,
            categoryName: i.categoryName ?? undefined,
          })),
        });
        if (promoResult.success && promoResult.discountAmount > 0) {
          promocodeCode = promoResult.code ?? String(payload.promocode).trim().toUpperCase();
          promocodeDiscountType = promoResult.discountType ?? 'percent';
          promocodeDiscountAmount = promoResult.discountAmount;
          totalBeforePromo = Math.max(0, subtotal - promocodeDiscountAmount + serviceFee + deliveryTotal - bonusUsed);
        } else if (!promoResult.success && payload.promocode) {
          throw new ValidationError(promoResult.reason ?? 'Промокод недействителен');
        }
      }
      const total = Math.max(0, totalBeforePromo);
      const orderNumber = generateOrderNumber();

      // 152-ФЗ: ПДн хранятся только в зашифрованном виде
      const deliveryAddressEnc =
        payload.delivery.type === 'delivery' && payload.delivery.address
          ? encrypt(JSON.stringify(payload.delivery.address))
          : null;

      const orderResult = await client.query(
        `INSERT INTO orders (
           order_number,
           user_id,
           customer_name,
           customer_phone,
           customer_email,
           status,
           delivery_type,
           delivery_address,
           delivery_address_encrypted,
           delivery_cost,
           delivery_extra_cost,
           requires_manager_approval,
           delivery_zone_name,
           delivery_cost_rub,
           delivery_extra_cost_rub,
           delivery_is_after_hours,
           delivery_requires_manager_approval,
           delivery_earliest_datetime,
           delivery_requested_datetime,
           delivery_calculation_reason,
           pickup_point_id,
           delivery_date,
           delivery_time,
           payment_type,
           payment_status,
           bonus_used,
           bonus_accrued,
           subtotal,
           service_fee,
           total,
           comment,
           recipient_name,
           recipient_phone,
           card_text,
           promocode_code,
           promocode_discount_type,
           promocode_discount_amount,
           source
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, NULL, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19,
           $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37
         )
         RETURNING id, order_number, total, status, payment_status, created_at`,
        [
          orderNumber,
          userId,
          encrypt(customerName),
          encrypt(normalizePhone(customerPhone)),
          encrypt(payload.customer.email || null),
          ORDER_STATUSES.PENDING,
          payload.delivery.type,
          deliveryAddressEnc,
          deliveryCost,
          deliveryExtraCost,
          requiresManagerApproval,
          deliverySnapshot?.zoneName ?? null,
          deliverySnapshot?.costRub ?? null,
          deliverySnapshot?.extraCostRub ?? null,
          deliverySnapshot?.isAfterHours ?? null,
          deliverySnapshot?.requiresManagerApproval ?? null,
          deliverySnapshot?.earliestDatetime ?? null,
          deliverySnapshot?.requestedDatetime ?? null,
          deliverySnapshot?.calculationReason ?? null,
          payload.delivery.type === 'pickup' ? payload.delivery.pickupPointId || null : null,
          payload.delivery.date,
          deliveryTimeForDb(payload.delivery.time),
          payload.paymentType,
          PAYMENT_STATUSES.PENDING_CONFIRMATION,
          bonusUsed,
          0,
          subtotal,
          serviceFee,
          total,
          encrypt(payload.comment || null),
          encrypt(recipientName),
          encrypt(normalizePhone(recipientPhone)),
          encrypt(cardTextValue),
          promocodeCode,
          promocodeDiscountType,
          promocodeDiscountAmount,
          orderSource,
        ]
      );

      const order = orderResult.rows[0];

      // Reserve bonuses immediately to avoid double spend
      if (bonusUsed > 0) {
        const updatedBonus = await client.query(
          `UPDATE users
           SET bonus_balance = bonus_balance - $1,
               updated_at = NOW()
           WHERE id = $2 AND bonus_balance >= $1
           RETURNING bonus_balance`,
          [bonusUsed, userId]
        );
        if (!updatedBonus.rows.length) {
          throw new ValidationError('Недостаточно бонусов для списания');
        }
        await client.query(
          `INSERT INTO bonus_history (user_id, order_id, type, amount, description)
           VALUES ($1, $2, 'used', $3, $4)`,
          [userId, order.id, bonusUsed, 'ORDER_BONUS_SPEND']
        );
      }

      if (promocodeCode) {
        const reserved = await reservePromocodeUsage(client, promocodeCode);
        if (!reserved) {
          throw new ValidationError('Промокод больше недоступен. Обновите данные и попробуйте снова.');
        }
      }

      for (const item of normalizedItems) {
        await client.query(
          `INSERT INTO order_items (
             order_id,
             product_id,
             product_name,
             product_price,
             quantity,
             total,
             product_image
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            order.id,
            item.productId,
            item.productName,
            item.price,
            item.quantity,
            item.total,
            item.productImage,
          ]
        );
      }

      await client.query(
        `INSERT INTO order_status_history (order_id, status, comment)
         VALUES ($1, $2, $3)`,
        [order.id, ORDER_STATUSES.PENDING, 'Ожидает подтверждения оплаты']
      );

      await client.query('COMMIT');

      logger.info('Order created', { orderId: order.id, orderNumber: order.order_number, userId: telegramUser.id });

      // Сразу отдаём успех и переводим на страницу оплаты; Posiflora и уведомления — в фоне
      res.json(
        buildSuccessResponse({
          id: order.id,
          orderNumber: order.order_number,
          total: Number(order.total),
          deliveryCost: deliveryTotal,
          status: order.status,
          paymentStatus: order.payment_status,
          createdAt: order.created_at,
          bonusUsed,
        })
      );

      setImmediate(() => {
        (async () => {
          try {
            await notifyManagerPaymentRequest({
              orderId: order.id,
              orderNumber: order.order_number,
              customerName,
              customerPhone,
              customerEmail: payload.customer.email || undefined,
              customerTelegramId: telegramUser?.id,
              customerTelegramUsername: telegramUser?.username || undefined,
              deliveryType: payload.delivery.type,
              deliveryAddress: payload.delivery.address,
              deliveryDate: payload.delivery.date,
              deliveryTime: payload.delivery.time ?? '',
              recipientName,
              recipientPhone,
              cardText: cardTextValue ?? undefined,
              comment: payload.comment || undefined,
              subtotal,
              serviceFee,
              deliveryCost,
              deliveryExtraCost,
              bonusUsed,
              total,
              promocodeCode: promocodeCode ?? undefined,
              promocodeDiscountAmount: promocodeDiscountAmount > 0 ? promocodeDiscountAmount : undefined,
              items: normalizedItems.map((item) => ({
                productId: item.productId,
                productName: item.productName,
                price: item.price,
                quantity: item.quantity,
                image: item.productImage,
              })),
            });
          } catch (e) {
            logger.error('Notify manager failed', { orderId: order.id, error: e instanceof Error ? e.message : String(e) });
          }
        })().catch((err: unknown) => {
          logger.error('Order background tasks failed (notification)', {
            orderId: order.id,
            orderNumber: order.order_number,
            error: err instanceof Error ? err.message : String(err),
          });
        });
      });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      await client.query("SET time zone 'Europe/Moscow'").catch(() => {});
      client.release();
    }
  }

  async list(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }

    const ordersResult = await db.query(
      `SELECT o.id, o.order_number, o.total, o.status, o.payment_status, o.created_at
       FROM orders o
       INNER JOIN users u ON o.user_id = u.id
       WHERE u.telegram_id = $1
       ORDER BY o.created_at DESC`,
      [telegramUser.id]
    );

    res.json(buildSuccessResponse({ 
      orders: ordersResult.rows.map(order => ({
        id: order.id,
        order_number: order.order_number,
        total: Number(order.total),
        status: order.status,
        payment_status: order.payment_status,
        created_at: order.created_at,
      }))
    }));
  }

  async getById(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }

    const orderId = parseInt(req.params.id, 10);

    if (Number.isNaN(orderId)) {
      throw new ValidationError('Invalid order ID');
    }

    const orderResult = await db.query(
      `SELECT o.id,
              o.order_number,
              o.total,
              o.status,
              o.payment_status,
              o.created_at,
              o.delivery_type,
              o.delivery_address,
              o.delivery_address_encrypted,
              o.delivery_date,
              o.delivery_time,
              o.payment_type,
              o.comment,
              o.recipient_name,
              o.recipient_phone,
              o.card_text
       FROM orders o
       INNER JOIN users u ON o.user_id = u.id
       WHERE o.id = $1 AND u.telegram_id = $2`,
      [orderId, telegramUser.id]
    );

    if (!orderResult.rows.length) {
      throw new NotFoundError('Order not found');
    }

    const itemsResult = await db.query(
      `SELECT oi.product_name, oi.product_price, oi.quantity, oi.total, oi.product_image, p.description as composition
       FROM order_items oi
       LEFT JOIN products p ON p.id = oi.product_id
       WHERE oi.order_id = $1`,
      [orderId]
    );

    const historyResult = await db.query(
      `SELECT status, comment, changed_at
       FROM order_status_history
       WHERE order_id = $1
       ORDER BY changed_at ASC`,
      [orderId]
    );

    const order = orderResult.rows[0];
    // 152-ФЗ: ПДн хранятся только в зашифрованном виде. Расшифровка только в памяти, не логировать.
    let deliveryAddress: unknown = null;
    const addressEnc = order.delivery_address_encrypted;
    if (addressEnc) {
      try {
        const raw = decrypt(addressEnc);
        deliveryAddress = raw ? JSON.parse(raw) : null;
      } catch {
        deliveryAddress = null;
      }
    } else if (order.delivery_address != null) {
      deliveryAddress =
        typeof order.delivery_address === 'string'
          ? (() => {
              try {
                return JSON.parse(order.delivery_address);
              } catch {
                return null;
              }
            })()
          : order.delivery_address;
    }

    res.json(
      buildSuccessResponse({
        id: order.id,
        order_number: order.order_number,
        total: Number(order.total),
        status: order.status,
        payment_status: order.payment_status,
        created_at: order.created_at,
        delivery_type: order.delivery_type,
        delivery_address: deliveryAddress,
        delivery_date: order.delivery_date,
        delivery_time: order.delivery_time,
        payment_type: order.payment_type,
        comment: decrypt(order.comment),
        recipient_name: decrypt(order.recipient_name),
        recipient_phone: decrypt(order.recipient_phone),
        card_text: decrypt(order.card_text),
        items: itemsResult.rows.map((item: { product_name: string; product_price: string; quantity: number; total: string; product_image: string | null; composition: string | null }) => ({
          product_name: item.product_name,
          product_price: Number(item.product_price),
          quantity: item.quantity,
          total: Number(item.total),
          product_image: item.product_image,
          composition: item.composition ?? undefined,
        })),
        history: historyResult.rows.map(entry => ({
          status: entry.status,
          comment: entry.comment,
          changed_at: entry.changed_at,
        })),
      })
    );
  }

  async uploadReceipt(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }

    const orderId = parseInt(req.params.id, 10);
    if (Number.isNaN(orderId)) {
      throw new ValidationError('Invalid order ID');
    }

    // Чек — чувствительные данные (платёжная информация, 152-ФЗ). Не сохраняем на диск, не логируем содержимое.
    const { imageDataUrl, fileName } = req.body as {
      imageDataUrl?: string;
      fileName?: string | null;
    };

    if (!imageDataUrl) {
      throw new ValidationError('Receipt image is required');
    }

    const match = imageDataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);
    if (!match) {
      throw new ValidationError('Unsupported receipt image format');
    }

    const imageBuffer = Buffer.from(match[2], 'base64');
    const maxSize = 4 * 1024 * 1024;
    if (imageBuffer.length > maxSize) {
      throw new ValidationError('Размер изображения слишком большой (до 4 МБ)');
    }

    // Валидация реального MIME-типа файла
    const { fileTypeFromBuffer } = await import('file-type');
    const fileTypeResult = await fileTypeFromBuffer(imageBuffer);
    const allowedMimeTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
    
    if (!fileTypeResult || !allowedMimeTypes.includes(fileTypeResult.mime)) {
      throw new ValidationError('Недопустимый формат изображения. Разрешены только PNG, JPEG, JPG, WebP');
    }

    const orderResult = await db.query(
      `SELECT o.order_number, o.customer_name, o.customer_phone
       FROM orders o
       INNER JOIN users u ON o.user_id = u.id
       WHERE o.id = $1 AND u.telegram_id = $2`,
      [orderId, telegramUser.id]
    );

    if (!orderResult.rows.length) {
      throw new NotFoundError('Order not found');
    }

    const order = orderResult.rows[0] as {
      order_number: string;
      customer_name: string;
      customer_phone: string;
    };
    const customerNameDec = decrypt(order.customer_name);
    const customerPhoneDec = decrypt(order.customer_phone);

    // Чеки не сохраняются на диск и не в БД — только отправка в Telegram (ephemeral).
    // Срок хранения — у Telegram (политика платформы). См. docs: срок хранения чеков.
    logger.info('Sending receipt to managers', {
      orderId,
      orderNumber: order.order_number,
      imageBufferSize: imageBuffer.length,
      fileName: fileName || 'receipt.jpg'
    });

    setImmediate(() => {
      void notifyManagerPaymentReceipt({
        orderId,
        orderNumber: order.order_number,
        customerName: customerNameDec ?? '',
        customerPhone: customerPhoneDec ?? '',
        customerTelegramId: telegramUser.id,
        customerTelegramUsername: telegramUser.username || undefined,
        imageBuffer,
        fileName: fileName || undefined,
      }).catch((error) => {
        logger.error('Failed to notify managers about receipt', {
          error,
          orderId,
          orderNumber: order.order_number,
          errorMessage: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined
        });
      });
    });

    res.json(buildSuccessResponse({ ok: true }));
  }

  async cancel(req: Request, res: Response): Promise<void> {
    const telegramUser = req.user;
    if (!telegramUser) {
      throw new UnauthorizedError('Missing Telegram user');
    }

    const orderId = parseInt(req.params.id, 10);
    if (Number.isNaN(orderId)) {
      throw new ValidationError('Invalid order ID');
    }

    const orderResult = await db.query(
      `SELECT o.id, o.user_id, o.bonus_used, o.status, o.payment_status, o.comment
       FROM orders o
       INNER JOIN users u ON o.user_id = u.id
       WHERE o.id = $1 AND u.telegram_id = $2`,
      [orderId, telegramUser.id]
    );

    if (!orderResult.rows.length) {
      throw new NotFoundError('Order not found');
    }

    const order = orderResult.rows[0] as {
      id: number;
      user_id: number;
      bonus_used: number;
      status: string;
      payment_status: string;
      comment: string | null;
    };

    // Safety: reject cancel of test orders unless ALLOW_E2E_ROLLBACK=true
    guardTestOrderRollback(decrypt(order.comment));

    if (
      order.status !== ORDER_STATUSES.PENDING ||
      order.payment_status !== PAYMENT_STATUSES.PENDING_CONFIRMATION
    ) {
      throw new ValidationError('Заказ нельзя отменить в текущем статусе');
    }

    const bonusUsed = Number(order.bonus_used) || 0;

    if (bonusUsed > 0) {
      await db.query(
        `UPDATE users
         SET bonus_balance = bonus_balance + $1, updated_at = NOW()
         WHERE id = $2`,
        [bonusUsed, order.user_id]
      );
      await db.query(
        `INSERT INTO bonus_history (user_id, order_id, type, amount, description)
         VALUES ($1, $2, 'cancelled', $3, 'ORDER_BONUS_REFUND')`,
        [order.user_id, order.id, bonusUsed]
      );
    }

    await db.query(
      `UPDATE orders SET status = $1 WHERE id = $2`,
      [ORDER_STATUSES.CANCELLED, order.id]
    );
    await db.query(
      `INSERT INTO order_status_history (order_id, status, comment)
       VALUES ($1, $2, $3)`,
      [order.id, ORDER_STATUSES.CANCELLED, 'Отменён клиентом']
    );

    res.json(buildSuccessResponse({ success: true, message: 'Заказ отменён' }));
  }
}

export const ordersController = new OrdersController();
