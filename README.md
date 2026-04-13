# Telegram Bot с Mini App для Posiflora

Telegram-бот с мини-приложением для автоматизации оформления заказов с интеграцией системы учёта Posiflora.

## 📚 Документация

- [**deploy/SETUP_DOMAIN_CICD.md**](deploy/SETUP_DOMAIN_CICD.md) — домен `beriohapkybot.ru`, SSL и автодеплой (GitHub Actions)
- [**docs/SUMMARY.md**](docs/SUMMARY.md) — выжимка проекта, что работает и что дорабатывать
- [**docs/architecture.md**](docs/architecture.md) — архитектура и структура
- [**docs/ORDER_FLOW.md**](docs/ORDER_FLOW.md) — поток заказов
- [**docs/DEPLOYMENT-COMMANDS.md**](docs/DEPLOYMENT-COMMANDS.md) — деплой и команды на сервере
- [**docs/DEPLOY-BACKEND.md**](docs/DEPLOY-BACKEND.md) — backend-only Docker / proxy rollout
- [**docs/API_REQUEST_TO_POSIFLORA.md**](docs/API_REQUEST_TO_POSIFLORA.md) — запросы к Posiflora API
- [**backend/docs/SAFETY_BOUNDARIES.md**](backend/docs/SAFETY_BOUNDARIES.md) — границы безопасности и source of truth

## 🎯 Основной функционал

- 📱 Telegram Mini App (WebApp)
- 🛒 Каталог товаров с корзиной
- 📦 Оформление заказов (доставка и самовывоз)
- 💰 Система бонусов
- 📊 Интеграция с Posiflora
- 🔔 Уведомления пользователям и менеджерам
- ℹ️ Раздел "О нас"

## 💳 Платный блок админки

Доступ в админку проверяется только по `ADMIN_TELEGRAM_IDS`.
Включение платного функционала (`Дашборд`, `Пользователи`, `Экспорт`, `Прогноз`, `Источники`) управляется одной переменной:

- `ADMIN_DASH=true` — полный функционал
- `ADMIN_DASH=false` — показываются промо-заглушки с описанием возможностей

## 🚀 Быстрый старт

### Предварительные требования

- Docker и Docker Compose
- Node.js 20+ (для локальной разработки без Docker)
- PostgreSQL и Redis (если запускаете без Docker)
- **Сервер (production):** 2 GB RAM, 40 GB SSD — см. [DEPLOYMENT-COMMANDS.md](docs/DEPLOYMENT-COMMANDS.md) (память и диск).

### Запуск через Docker (рекомендуется)

1. **Настройка переменных окружения**

   ⚠️ **ВАЖНО:** Никогда не коммитьте файлы с секретами в Git!
   
   Создайте файл `env.txt` в корне проекта на основе `env.example`:
   ```bash
   cp env.example env.txt
   ```

   Отредактируйте `env.txt` и укажите:
   - `TELEGRAM_BOT_TOKEN` - токен вашего Telegram бота (получите от @BotFather)
   - (опционально) `TELEGRAM_BOT_API_PROXY` или `TELEGRAM_PROXY_URL` — исходящий прокси до `api.telegram.org` (например `socks5h://host:1080`, `http://host:3128`). При старте backend пишет в лог режим транспорта (`[Startup] Telegram Bot API HTTP path`).
   - `WEBAPP_URL` - URL вашего Mini App (для production используйте реальный домен)
   - `API_URL` - URL вашего API (для production используйте реальный домен)
   - `DB_PASSWORD` - надежный пароль для базы данных

2. **Запуск всех сервисов**

   ```bash
   docker compose up -d
   ```

   Это запустит:
   - PostgreSQL (порт 5432)
   - Redis (порт 6379)
   - Backend API (порт 3000)
   - Frontend Mini App (порт 5173)

3. **Выполнение миграций БД**

   ```bash
   # Применение миграций схемы
   docker compose exec backend npm run migrate
   
   # Загрузка тестовых данных (опционально)
   docker compose exec backend npm run seed
   ```

   **Очистка БД от тестовых данных** (заказы, корзины, поддержка — пользователи и каталог остаются):

   ```bash
   docker compose exec backend npm run db:clean-test
   ```

4. **Проверка работы**

   - Backend API Health Check: http://localhost:3000/health
     - Проверяет подключение к БД и Redis
     - Возвращает статус всех сервисов
   - Frontend: http://localhost:5173
   - Telegram Bot: отправьте `/start` вашему боту

4. **Остановка**

   ```bash
   docker compose down
   ```

5. **Просмотр логов**

   ```bash
   # Все сервисы (последние 100 строк)
   docker compose logs --tail=100

   # Только backend (в реальном времени)
   docker compose logs -f backend

   # Только backend (последние 200 строк)
   docker compose logs --tail=200 backend

   # Поиск проблем с callback (кнопки подтверждения)
   docker compose logs backend | grep -i "callback\|payment"

   # Поиск ошибок
   docker compose logs backend | grep -i "error\|ERROR"

   # Просмотр файлов логов приложения
   docker compose exec backend tail -f logs/combined.log
   docker compose exec backend tail -f logs/error.log
   ```

   **Подробная инструкция:** [docs/LOGS.md](docs/LOGS.md) - Полное руководство по просмотру и анализу логов

### Запуск без Docker (локальная разработка)

1. **Установка зависимостей**

   ```bash
   # Backend
   cd backend
   npm install

   # Frontend
   cd frontend
   npm install
   ```

2. **Настройка базы данных**

   Убедитесь, что PostgreSQL и Redis запущены:
   ```bash
   # PostgreSQL
   createdb beriohabky_db

   # Redis (обычно запускается автоматически)
   redis-server
   ```

3. **Запуск миграций БД** (после настройки)

   ```bash
   cd backend
   npm run migrate
   ```

4. **Запуск сервисов**

   ```bash
   # Terminal 1 - Backend
   cd backend
   npm run dev

   # Terminal 2 - Frontend
   cd frontend
   npm run dev
   ```

### Развёртывание на сервере (VPS без Docker)

В корне репозитория нет `package.json` — бэкенд и фронт в отдельных папках. На сервере:

1. **Клонируйте репозиторий и перейдите в backend**
   ```bash
   cd /opt/TG_BOT_Chvetyk/TG_BOT_Chvetyk/backend
   ```

2. **Установите зависимости** (обязательно без `--production`, чтобы установились TypeScript и dev-зависимости для сборки)
   ```bash
   npm install
   ```

3. **Соберите проект**
   ```bash
   npm run build
   ```

4. **Запустите бэкенд**
   ```bash
   npm start
   ```

   Для работы в фоне через PM2:
   ```bash
   pm2 start dist/index.js --name chvetyk-backend
   pm2 save
   pm2 startup
   ```

5. **Файл `.env`** должен лежать в папке `backend/`. Удобнее всего начать с шаблона:
   ```bash
   cp backend/.env.example backend/.env
   ```
   Обязательные переменные: `TELEGRAM_BOT_TOKEN`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `PII_ENCRYPTION_KEY`, `PII_HASH_SALT`, а в production — `API_URL`, `WEBAPP_URL`, `CORS_ORIGIN`.
   Для админки достаточно двух параметров: `ADMIN_TELEGRAM_IDS` и `ADMIN_DASH=true|false` (`false` показывает промо-описания вместо функционала Dashboard/Users/Export/Forecast/Источники).
   Не храните реальные секреты в git.

**Важно:** не запускайте `npm run dev` из корня проекта (`/opt/TG_BOT_Chvetyk/TG_BOT_Chvetyk`) — там нет `package.json`. Всегда переходите в `backend/` или `frontend/`.

### Настройка Telegram Bot

1. Получите токен бота от [@BotFather](https://t.me/BotFather)
2. Добавьте токен в `.env` файл
3. Настройте WebApp URL в BotFather:
   ```
   /setmenubutton
   Выберите бота
   Введите URL вашего Mini App: https://your-domain.com
   ```

### Структура проекта

```
TG_BOT_Chvetyk/
├── backend/          # Backend API (Node.js + TypeScript + Express)
├── frontend/         # Mini App (React + TypeScript + Vite)
├── docker-compose.yml
├── backend/.env.example
└── README.md
```

### Что настроить после получения данных от Posiflora

1. **API интеграция** (`backend/src/integrations/posiflora/`)
   - Добавить URL и ключ API в `.env`
   - Реализовать методы интеграции

2. **Каталог товаров**
   - Настроить синхронизацию с Posiflora
   - Реализовать загрузку категорий и товаров

3. **Заказы**
   - Настроить создание заказов в Posiflora
   - Реализовать отслеживание статусов

4. **Бонусы**
   - Настроить интеграцию с бонусной системой Posiflora
   - Реализовать расчёт и начисление бонусов

5. **Доставка**
   - Настроить расчёт стоимости доставки
   - Добавить точки самовывоза

Подробнее: [MATERIALS_REQUEST.md](MATERIALS_REQUEST.md) и [POSIFLORA_API_REQUIREMENTS.md](POSIFLORA_API_REQUIREMENTS.md)

## 📋 Референсы

Боты на основе которых делается проект:
- @FlowersStudioBot
- @BunchMskBot
- @FlowersStudioBot (текущий бот)

## ⚡ Быстрый старт

### Через Docker (рекомендуется)

```bash
# 1. Запустите все сервисы
docker compose up -d

# 2. Выполните миграции БД
docker compose exec backend npm run migrate

# 3. Загрузите тестовые данные (13 товаров и 5 категорий)
docker compose exec backend npm run seed

# 4. Откройте бота в Telegram: @FlowersStudioBot
# 5. Отправьте /start и нажмите кнопку "🌺 Открыть каталог"
```

**Подробные инструкции:**
- [SETUP_INSTRUCTIONS.md](SETUP_INSTRUCTIONS.md) - Пошаговые инструкции по настройке
- [QUICK_START.md](QUICK_START.md) - Быстрый старт и настройка после получения данных от Posiflora
- [DEPLOYMENT.md](DEPLOYMENT.md) - Инструкции по развертыванию на production

## ✅ Что уже работает

- ✅ Telegram Bot с командами `/start`, `/help`, `/menu`
- ✅ Mini App с каталогом товаров (13 товаров для демонстрации)
- ✅ Страница товара с детальной информацией
- ✅ Корзина с добавлением/удалением товаров
- ✅ Форма оформления заказа с валидацией
- ✅ Загрузка чеков об оплате с валидацией MIME-типа
- ✅ Просмотр детальной информации о заказах в профиле
- ✅ Сохранение и использование адресов доставки
- ✅ База данных с миграциями и seed данными
- ✅ API для товаров и категорий
- ✅ Кэширование с Redis
- ✅ Улучшения безопасности (валидация файлов, фильтрация логов, HTTPS редирект)
- ✅ Health check с проверкой БД и Redis
- ✅ Валидация на уровне БД (CHECK constraints)

## 🔒 Безопасность

Проект включает следующие меры безопасности:

- ✅ Валидация MIME-типа загружаемых файлов
- ✅ Ограничение размера и количества загружаемых файлов
- ✅ Фильтрация чувствительных данных в логах
- ✅ HTTPS редирект в production
- ✅ Валидация на уровне базы данных (CHECK constraints)
- ✅ Rate limiting для API эндпойнтов
- ✅ Валидация Telegram initData с проверкой подписи
- ✅ Параметризованные SQL-запросы (защита от SQL-инъекций)

**Важно:** 
- Никогда не коммитьте файлы с секретами (`env.txt`) в Git
- Используйте `env.example` как шаблон
- См. [docs/security-audit.md](docs/security-audit.md) для полного отчета по безопасности

## 📚 Документация

- [Архитектура проекта](docs/architecture.md)
- [Backend документация](docs/backend.md)
- [Frontend документация](docs/frontend.md)
- [Авторизация и initData](docs/auth.md)
- [Аудит безопасности](docs/security-audit.md)

## 🔗 Полезные ссылки

- [Telegram Bot API](https://core.telegram.org/bots/api)
- [Telegram Mini Apps](https://core.telegram.org/bots/webapps)
- [Posiflora API](https://posiflora.ru) (документация от заказчика)

## 📝 Лицензия

Проект разрабатывается согласно техническому заданию от Заказчика.
