/**
 * Очистка БД от тестовых заказов, корзин, поддержки и аналитики.
 * Пользователи и каталог (categories, products) сохраняются.
 *
 * Запуск: npm run db:clean-test (локально) или
 * docker compose exec backend npm run db:clean-test (на сервере)
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { db } from '../database/connection';

async function main() {
  const sqlPath = join(__dirname, '../database/scripts/clean-test-data.sql');
  const sql = readFileSync(sqlPath, 'utf-8');

  console.log('🧹 Очистка тестовых данных...');
  await db.query(sql);
  console.log('✅ Готово. Заказы, корзины, поддержка и аналитика удалены. Пользователи сохранены.');
  console.log('   Каталог (категории и товары) сохранён.');
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Ошибка:', err.message);
  process.exit(1);
});
