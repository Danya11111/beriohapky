-- Сервисный сбор 10% от стоимости заказа (доставка отдельно)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS service_fee DECIMAL(10, 2) DEFAULT 0;

COMMENT ON COLUMN orders.service_fee IS 'Сервисный сбор 10% от subtotal (входит в стоимость заказа, доставка не входит)';
