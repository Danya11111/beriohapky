import { createApp } from './api/app';
import { config } from './config';
import { logger } from './utils/logger';
import { testConnection } from './database/connection';
import { db } from './database/connection';
import { runMigrations } from './database/migrate';
import { startBot } from './bot/bot';
import { startSupportAutoCloseScheduler } from './bot/support/support.autoclose';
import { startManagerNotificationCleanup } from './bot/notifications/manager-notification-cleanup';
import { startDailyOrdersSummary } from './bot/notifications/daily-orders-summary';
import { startRevenueAlertCron } from './bot/notifications/revenue-alert';
import { startAdminDailyReportCron } from './bot/notifications/admin-daily-report';
import { customerData } from './config/customer-data';
import { cleanupAttributionPending } from './services/attribution-maintenance.service';
import { buildAttributionOperationalSummary } from './services/attribution-operational-summary.service';

async function startServer(): Promise<void> {
  try {
    const isE2eMode = process.env.E2E_TEST_MODE === 'true';
    // Обработка необработанных исключений
    process.on('uncaughtException', (error) => {
      logger.error('Uncaught Exception:', error);
      // Не завершаем процесс сразу, даем время на логирование
      setTimeout(() => {
        process.exit(1);
      }, 1000);
    });

    process.on('unhandledRejection', (reason, promise) => {
      logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
    });

    // Проверка подключения к БД с повторными попытками
    logger.info('Connecting to database...');
    let dbConnected = false;
    for (let attempt = 1; attempt <= 5; attempt++) {
      dbConnected = await testConnection();
      if (dbConnected) {
        logger.info('✅ Database connection established');
        break;
      }
      logger.warn(`Database connection attempt ${attempt}/5 failed, retrying in 3s...`);
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    
    if (!dbConnected) {
      logger.error('❌ Failed to connect to database after 5 attempts');
      logger.warn('Continuing anyway, but database operations may fail...');
    }

    if (config.migrations.enabled) {
      logger.info('Running database migrations...');
      try {
        await runMigrations();
      } catch (error) {
        logger.error('Migration failed:', error);
        // Не завершаем процесс, возможно миграции уже применены
      }
    }

    // Backward-compatible runtime guard:
    // some production envs run with RUN_MIGRATIONS=false, so ensure required admin columns exist.
    try {
      await db.query(`ALTER TABLE products ADD COLUMN IF NOT EXISTS cost_price DECIMAL(10,2)`);
      await db.query(`
        DO $$
        BEGIN
          IF NOT EXISTS (
            SELECT 1 FROM pg_constraint WHERE conname = 'check_products_cost_price_non_negative'
          ) THEN
            ALTER TABLE products
            ADD CONSTRAINT check_products_cost_price_non_negative
            CHECK (cost_price IS NULL OR cost_price >= 0);
          END IF;
        END
        $$;
      `);
    } catch (schemaErr) {
      logger.warn('Failed to ensure products.cost_price schema guard', { schemaErr });
    }

    try {
      await db.query(`
        CREATE TABLE IF NOT EXISTS promocodes (
          id SERIAL PRIMARY KEY,
          code VARCHAR(64) NOT NULL UNIQUE,
          description TEXT,
          discount_type VARCHAR(20) NOT NULL DEFAULT 'percent',
          discount_value DECIMAL(10, 2) NOT NULL,
          min_order_sum DECIMAL(10, 2) NOT NULL DEFAULT 0,
          usage_limit INTEGER,
          usage_count INTEGER NOT NULL DEFAULT 0,
          starts_at TIMESTAMPTZ,
          ends_at TIMESTAMPTZ,
          is_active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
    } catch (schemaErr) {
      logger.warn('Failed to ensure promocodes schema guard', { schemaErr });
    }
    try {
      await db.query(`
        CREATE TABLE IF NOT EXISTS admin_action_logs (
          id BIGSERIAL PRIMARY KEY,
          admin_telegram_id BIGINT,
          admin_role VARCHAR(20),
          method VARCHAR(16) NOT NULL,
          path TEXT NOT NULL,
          action_type VARCHAR(120),
          entity_type VARCHAR(64),
          entity_id VARCHAR(128),
          entity_label TEXT,
          reason TEXT,
          change_summary TEXT,
          status VARCHAR(16) NOT NULL,
          status_code INTEGER NOT NULL,
          duration_ms INTEGER,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await db.query(`
        CREATE INDEX IF NOT EXISTS idx_admin_action_logs_created_at
        ON admin_action_logs (created_at DESC)
      `);
      await db.query(`
        CREATE INDEX IF NOT EXISTS idx_admin_action_logs_action_type
        ON admin_action_logs (action_type)
      `);
      await db.query(`
        CREATE INDEX IF NOT EXISTS idx_admin_action_logs_entity
        ON admin_action_logs (entity_type, entity_id)
      `);
    } catch (schemaErr) {
      logger.warn('Failed to ensure admin_action_logs schema guard', { schemaErr });
    }

    // Attribution schema guard: keeps source attribution resilient even when migrations are disabled.
    try {
      await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS initial_source VARCHAR(50) DEFAULT NULL`);
      await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_source_param VARCHAR(50) DEFAULT NULL`);
      await db.query(`
        CREATE TABLE IF NOT EXISTS telegram_start_payloads (
          id BIGSERIAL PRIMARY KEY,
          telegram_id BIGINT NOT NULL,
          source_code VARCHAR(50) NOT NULL,
          origin VARCHAR(32) NOT NULL DEFAULT 'deeplink_start',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          expires_at TIMESTAMPTZ NOT NULL,
          consumed_at TIMESTAMPTZ NULL
        )
      `);
      await db.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS uq_telegram_start_payloads_telegram_id
         ON telegram_start_payloads (telegram_id)`
      );
      await db.query(
        `CREATE INDEX IF NOT EXISTS idx_telegram_start_payloads_expires_at
         ON telegram_start_payloads (expires_at)`
      );
      await db.query(
        `CREATE INDEX IF NOT EXISTS idx_telegram_start_payloads_lookup_active
         ON telegram_start_payloads (telegram_id, created_at DESC)
         WHERE consumed_at IS NULL`
      );
    } catch (schemaErr) {
      logger.warn('Failed to ensure attribution schema guard', { schemaErr });
    }
    logger.info('Attribution runtime config', {
      webappUrl: config.telegram.webappUrl,
      apiUrl: config.apiUrl,
      botUsername: (customerData as any)?.trafficSources?.botUsername ?? null,
      botUsernameSource: process.env.BOT_USERNAME ? 'env' : 'customer_data_default',
    });
    const attributionSummary = buildAttributionOperationalSummary({
      apiUrl: config.apiUrl,
      webappUrl: config.telegram.webappUrl,
      botUsername: (customerData as any)?.trafficSources?.botUsername ?? '',
      nodeEnv: config.nodeEnv,
      corsOrigins: config.cors.origin,
    });
    attributionSummary.driftSummary.errors.forEach((error) => {
      logger.error('attribution_config_drift_detected', {
        status: 'attribution_config_drift_detected',
        severity: 'error',
        issue: error,
      });
    });
    attributionSummary.driftSummary.warnings.forEach((warning) => {
      logger.warn('attribution_config_drift_detected', {
        status: 'attribution_config_drift_detected',
        severity: 'warning',
        issue: warning,
      });
    });
    logger.info('source_attribution_startup_summary', {
      status: 'source_attribution_startup_summary',
      ...attributionSummary,
      externalEntryPointsManualCheckRequired: true,
      checksRequired: [
        'verify_botfather_menu_button_url_matches_WEBAPP_URL',
        'verify_setChatMenuButton_sync_success_in_logs',
        'verify_admin_diagnostics_source_attribution_endpoint_returns_pending_table_exists_true',
      ],
      operatorHint: 'Startup checks do not validate BotFather state. Manual verification is required after each deploy.',
    });
    logger.warn('source_attribution_manual_verification_required', {
      status: 'source_attribution_manual_verification_required',
      reason: 'botfather_and_telegram_client_state_are_external',
    });
    await cleanupAttributionPending();
    setInterval(() => {
      void cleanupAttributionPending();
    }, 6 * 60 * 60 * 1000);

    // Запуск API сервера
    const app = createApp();
    const server = app.listen(config.port, '0.0.0.0', () => {
      logger.info(`🚀 Server running on port ${config.port}`);
      logger.info(`📍 API URL: ${config.apiUrl}`);
      logger.info(`🌐 Environment: ${config.nodeEnv}`);
    });

    // Обработка ошибок сервера
    server.on('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        logger.error(`Port ${config.port} is already in use`);
      } else {
        logger.error('Server error:', error);
      }
    });

    // Запуск Telegram Bot (не блокируем запуск сервера при ошибке бота)
    logger.info('Starting Telegram Bot...');
    try {
      if (isE2eMode) {
        logger.warn('E2E_TEST_MODE enabled: bot startup and cron jobs are skipped');
      } else {
        await startBot();
      }
      const ordersChatId = config.orders?.groupChatId ?? config.managers?.groupChatId;
      if (!isE2eMode && ordersChatId != null && Number.isFinite(Number(ordersChatId))) {
        logger.info('Orders group chat_id (full order/receipt go to client topic only, not General)', {
          ordersGroupChatId: Number(ordersChatId),
        });
        logger.warn('Ensure bot has Manage Topics and Send Messages in the orders supergroup.');
      } else if (!isE2eMode) {
        logger.warn('Orders group chat_id not set; order notifications to group will be skipped.');
      }
      if (!isE2eMode) {
        startSupportAutoCloseScheduler();
        startManagerNotificationCleanup();
        startDailyOrdersSummary();
        startRevenueAlertCron();
        startAdminDailyReportCron();
      }
      // Автозакрытие тем заказов отключено: темы не закрываются при деплое и по таймеру.
      
      // Периодическая проверка webhook (каждую минуту для более быстрого восстановления)
      if (!isE2eMode) setInterval(async () => {
        try {
          const { getBot } = await import('./bot/bot');
          const bot = getBot();
          const webhookInfo = await bot.telegram.getWebhookInfo();
          const expectedWebhookUrl = `${config.apiUrl}/api/telegram/webhook`;
          
          if (!webhookInfo.url || webhookInfo.url !== expectedWebhookUrl) {
            logger.warn('⚠️ Webhook was removed or changed, re-setting...', {
              currentUrl: webhookInfo.url || '(empty)',
              expectedUrl: expectedWebhookUrl,
              pendingUpdates: webhookInfo.pending_update_count,
            });
            
            try {
              // В production без secret_token webhook не устанавливаем — защита от поддельных update
              if (config.nodeEnv === 'production' && !config.telegram.webhookSecret) {
                logger.error('TELEGRAM_WEBHOOK_SECRET is required in production when using webhook. Skipping webhook set.');
                return;
              }
              // Очищаем старый webhook
              await bot.telegram.deleteWebhook({ drop_pending_updates: false });
              await new Promise(resolve => setTimeout(resolve, 1000));
              
              // Устанавливаем новый (secret_token обязателен в prod — защита от поддельных webhook)
              const webhookOpts = {
                drop_pending_updates: false,
                allowed_updates: ['message', 'callback_query', 'inline_query', 'chosen_inline_result'] as const,
                ...(config.telegram.webhookSecret && { secret_token: config.telegram.webhookSecret }),
              };
              const setResult = await bot.telegram.setWebhook(expectedWebhookUrl, webhookOpts);
              
              logger.info('✅ Webhook re-set:', { 
                url: expectedWebhookUrl,
                result: setResult,
              });
              
              // Проверяем через 5 секунд (больше времени для Telegram)
              await new Promise(resolve => setTimeout(resolve, 5000));
              const verifyInfo = await bot.telegram.getWebhookInfo();
              if (verifyInfo.url === expectedWebhookUrl) {
                logger.info('✅ Webhook verified after re-set', {
                  url: verifyInfo.url,
                  pendingUpdates: verifyInfo.pending_update_count,
                });
              } else {
                logger.error('❌ Webhook re-set but verification failed:', {
                  expected: expectedWebhookUrl,
                  actual: verifyInfo.url || '(empty)',
                  pendingUpdates: verifyInfo.pending_update_count,
                });
                logger.warn('💡 This may indicate that Telegram cannot reach the endpoint or it responds incorrectly');
              }
            } catch (setError: any) {
              logger.error('❌ Failed to re-set webhook:', {
                errorMessage: setError?.message,
                errorCode: setError?.response?.error_code,
                errorDescription: setError?.response?.description,
              });
            }
          } else {
            logger.debug('✅ Webhook is correctly set:', { 
              url: webhookInfo.url,
              pendingUpdates: webhookInfo.pending_update_count,
            });
          }
        } catch (error) {
          logger.warn('⚠️ Webhook check failed:', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }, 60 * 1000); // Каждую минуту для более быстрого восстановления
    } catch (error) {
      logger.error('Failed to start Telegram Bot:', error);
      logger.warn('Continuing without bot...');
    }

    // Graceful shutdown
    process.on('SIGTERM', () => {
      logger.info('SIGTERM received, shutting down gracefully...');
      server.close(() => {
        logger.info('HTTP server closed');
        process.exit(0);
      });
      // Принудительное завершение через 10 секунд
      setTimeout(() => {
        logger.error('Forced shutdown after timeout');
        process.exit(1);
      }, 10000);
    });

    process.on('SIGINT', () => {
      logger.info('SIGINT received, shutting down gracefully...');
      server.close(() => {
        logger.info('HTTP server closed');
        process.exit(0);
      });
      // Принудительное завершение через 10 секунд
      setTimeout(() => {
        logger.error('Forced shutdown after timeout');
        process.exit(1);
      }, 10000);
    });
  } catch (error) {
    logger.error('Failed to start server:', error);
    // Даем время на логирование перед завершением
    setTimeout(() => {
      process.exit(1);
    }, 2000);
  }
}

// Запуск приложения
startServer();
