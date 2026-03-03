-- order_items.product_id хранит Floria product id (floria_id), не id из таблицы products.
-- Убираем FK на products(id), чтобы оформление заказа не падало с violation.
ALTER TABLE order_items
  DROP CONSTRAINT IF EXISTS order_items_product_id_fkey;
