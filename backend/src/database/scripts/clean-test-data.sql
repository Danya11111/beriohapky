-- Очистка тестовых заказов, корзин, поддержки и аналитики.
-- Пользователи и каталог (categories, products) сохраняются.
-- Запуск: npm run db:clean-test (из папки backend)

BEGIN;

-- 1. Дочерние таблицы заказов (удалить до orders)
DELETE FROM order_items;
DELETE FROM order_status_history;

-- 2. Бонусы (связаны с заказами и пользователями)
DELETE FROM bonus_transactions;
DELETE FROM bonus_history;

-- 3. Заказы
DELETE FROM orders;

-- 4. Корзины
DELETE FROM carts;

-- 5. Заявки субъекта ПДн (152-ФЗ)
DELETE FROM pd_subject_requests;

-- 6. Тикеты поддержки
DELETE FROM support_tickets;

-- 7. Темы менеджеров (привязка телефона к теме в группе)
DELETE FROM manager_order_topics;

-- 8. Пользователи (закомментировано — сохраняем пользователей)
-- DELETE FROM users;

-- 9. Снапшоты дашборда (аналитика)
DELETE FROM admin_dashboard_snapshots;

-- 10. Промокоды (опционально — раскомментируйте, если нужно очистить)
-- DELETE FROM promocodes;

COMMIT;
