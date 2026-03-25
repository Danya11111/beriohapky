import { db } from '../database/connection';
import { encrypt, piiSearchHash } from '../services/crypto.service';
import { normalizePhone } from '../utils/phone';

async function seedAdminE2E(): Promise<void> {
  await db.query('BEGIN');
  try {
    await db.query('TRUNCATE TABLE order_items, orders, admin_action_logs, promocodes, products, categories, users RESTART IDENTITY CASCADE');

    for (let i = 1; i <= 8; i += 1) {
      await db.query(
        `INSERT INTO categories (name, slug, sort_order, is_active)
         VALUES ($1, $2, $3, true)`,
        [`Категория ${i}`, `cat-${i}`, i - 1]
      );
    }

    for (let i = 1; i <= 120; i += 1) {
      await db.query(
        `INSERT INTO products
         (category_id, name, description, price, images, in_stock, is_hit, sort_order, is_active, composition)
         VALUES ($1, $2, $3, $4, $5::jsonb, true, false, $6, true, $7::jsonb)`,
        [((i - 1) % 8) + 1, `Товар ${i}`, `Описание ${i}`, 1000 + i * 5, JSON.stringify([]), i - 1, JSON.stringify([])]
      );
    }

    for (let i = 1; i <= 220; i += 1) {
      const phone = `+7999${String(100000 + i).padStart(6, '0')}`;
      await db.query(
        `INSERT INTO users
         (telegram_id, telegram_username, name, phone, phone_search_hash, bonus_balance, source, initial_source, last_source_param, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW() - ($10 || ' hours')::interval)`,
        [
          600000 + i,
          `user_${i}`,
          encrypt(`Тестовый Пользователь ${i}`),
          encrypt(phone),
          piiSearchHash('phone', normalizePhone(phone)),
          i % 50,
          i % 2 === 0 ? 'vk' : 'instagram',
          i % 2 === 0 ? 'vk' : 'instagram',
          i % 2 === 0 ? 'vk' : 'instagram',
          i,
        ]
      );
    }

    for (let i = 1; i <= 180; i += 1) {
      const userId = ((i - 1) % 220) + 1;
      await db.query(
        `INSERT INTO orders (user_id, total, status, payment_status, source, created_at)
         VALUES ($1, $2, 'completed', 'paid', $3, NOW() - ($4 || ' hours')::interval)`,
        [userId, 1200 + i * 10, i % 2 === 0 ? 'vk' : 'instagram', i]
      );
    }

    await db.query(
      `INSERT INTO promocodes (code, description, discount_type, discount_value, min_order_sum, usage_limit, usage_count, is_active)
       VALUES
       ('WELCOME10', 'Приветственный', 'percent', 10, 0, NULL, 0, true),
       ('SPRING500', 'Весенняя скидка', 'fixed', 500, 2000, 50, 3, true)`
    );

    for (let i = 1; i <= 260; i += 1) {
      await db.query(
        `INSERT INTO admin_action_logs
        (admin_telegram_id, admin_role, method, path, action_type, entity_type, entity_id, entity_label, reason, change_summary, status, status_code, duration_ms, created_at)
        VALUES
        (111, 'owner', 'PUT', '/api/admin/catalog/products/' || $1::text, 'admin.catalog.product.update', 'product', $1::text, 'Товар ' || $1::text,
         CASE WHEN $1 % 5 = 0 THEN 'Корректировка оператором' ELSE NULL END,
         CASE WHEN $1 % 3 = 0 THEN 'price: 1200 -> 1300; is_active: true -> false' ELSE 'name: old -> new' END,
         CASE WHEN $1 % 17 = 0 THEN 'failure' ELSE 'success' END,
         CASE WHEN $1 % 17 = 0 THEN 500 ELSE 200 END,
         20 + ($1 % 8),
         NOW() - ($2 || ' minutes')::interval)`,
        [i, i]
      );
    }

    await db.query('COMMIT');
    // eslint-disable-next-line no-console
    console.log('E2E seed completed');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    await db.end();
  }
}

void seedAdminE2E();

