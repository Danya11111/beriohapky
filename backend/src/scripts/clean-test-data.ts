/**
 * Очистка БД от тестовых заказов, корзин, поддержки и аналитики.
 * По умолчанию пользователи сохраняются.
 *
 * Запуск:
 *   npm run db:clean-test                    — сохранить пользователей
 *   npm run db:clean-test -- --delete-users  — удалить также пользователей
 *   docker compose exec backend npm run db:clean-test -- --delete-users
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { db } from '../database/connection';

const DELETE_USERS = process.argv.includes('--delete-users');

async function main() {
  const sqlPath = join(__dirname, '../database/scripts/clean-test-data.sql');
  let sql = readFileSync(sqlPath, 'utf-8');

  if (DELETE_USERS) {
    sql = sql.replace(/-- DELETE FROM users;/g, 'DELETE FROM users;');
    console.log('🧹 Очистка тестовых данных (включая пользователей)...');
  } else {
    console.log('🧹 Очистка тестовых данных (пользователи сохраняются)...');
  }

  await db.query(sql);

  if (DELETE_USERS) {
    console.log('✅ Готово. Заказы, пользователи, корзины, поддержка и аналитика удалены.');
  } else {
    console.log('✅ Готово. Заказы, корзины, поддержка и аналитика удалены. Пользователи сохранены.');
  }
  console.log('   Каталог (категории и товары) сохранён.');
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Ошибка:', err.message);
  process.exit(1);
});
