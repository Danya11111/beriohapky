import { ValidationError } from '../utils/errors';

type Queryable = {
  query: (text: string, params?: any[]) => Promise<{ rows: any[] }>;
};

const BONUS_SPEND_DESCRIPTION = 'ORDER_BONUS_SPEND';
const BONUS_REFUND_DESCRIPTION = 'ORDER_BONUS_REFUND';

async function hasBonusHistoryRecord(
  db: Queryable,
  userId: number,
  orderId: number,
  type: string,
  description: string
): Promise<boolean> {
  const result = await db.query(
    `SELECT 1
     FROM bonus_history
     WHERE user_id = $1
       AND order_id = $2
       AND type = $3
       AND description = $4
     LIMIT 1`,
    [userId, orderId, type, description]
  );

  return result.rows.length > 0;
}

export async function spendOrderBonusesIfNeeded(
  db: Queryable,
  params: {
    userId: number;
    orderId: number;
    bonusUsed: number;
  }
): Promise<{ spent: boolean }> {
  const bonusUsed = Number(params.bonusUsed || 0);
  if (bonusUsed <= 0) {
    return { spent: false };
  }

  const alreadySpent = await hasBonusHistoryRecord(
    db,
    params.userId,
    params.orderId,
    'used',
    BONUS_SPEND_DESCRIPTION
  );
  if (alreadySpent) {
    return { spent: false };
  }

  const updatedBonus = await db.query(
    `UPDATE users
     SET bonus_balance = bonus_balance - $1,
         updated_at = NOW()
     WHERE id = $2 AND bonus_balance >= $1
     RETURNING bonus_balance`,
    [bonusUsed, params.userId]
  );

  if (!updatedBonus.rows.length) {
    throw new ValidationError('Недостаточно бонусов для подтверждения заказа. Подтвердите оплату без списания бонусов или уменьшите списание.');
  }

  await db.query(
    `INSERT INTO bonus_history (user_id, order_id, type, amount, description)
     VALUES ($1, $2, 'used', $3, $4)`,
    [params.userId, params.orderId, bonusUsed, BONUS_SPEND_DESCRIPTION]
  );

  return { spent: true };
}

export async function refundOrderBonusesIfSpent(
  db: Queryable,
  params: {
    userId: number;
    orderId: number;
    bonusUsed: number;
  }
): Promise<{ refunded: boolean }> {
  const bonusUsed = Number(params.bonusUsed || 0);
  if (bonusUsed <= 0) {
    return { refunded: false };
  }

  const wasSpent = await hasBonusHistoryRecord(
    db,
    params.userId,
    params.orderId,
    'used',
    BONUS_SPEND_DESCRIPTION
  );
  if (!wasSpent) {
    return { refunded: false };
  }

  const alreadyRefunded = await hasBonusHistoryRecord(
    db,
    params.userId,
    params.orderId,
    'cancelled',
    BONUS_REFUND_DESCRIPTION
  );
  if (alreadyRefunded) {
    return { refunded: false };
  }

  await db.query(
    `UPDATE users
     SET bonus_balance = bonus_balance + $1,
         updated_at = NOW()
     WHERE id = $2`,
    [bonusUsed, params.userId]
  );

  await db.query(
    `INSERT INTO bonus_history (user_id, order_id, type, amount, description)
     VALUES ($1, $2, 'cancelled', $3, $4)`,
    [params.userId, params.orderId, bonusUsed, BONUS_REFUND_DESCRIPTION]
  );

  return { refunded: true };
}
