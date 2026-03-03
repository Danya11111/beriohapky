import express, { Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import Joi from 'joi';
import fs from 'fs';
import path from 'path';
import { config } from '../config';
import { ForbiddenError } from '../utils/errors';
import { logger } from '../utils/logger';
import { requestLogger } from './middlewares/request-logger';
import { requestIdMiddleware } from './middlewares/request-id';
import { errorHandler } from './middlewares/error-handler';
import { notFoundHandler } from './middlewares/not-found-handler';

import productsRoutes from './routes/products.routes';
import categoriesRoutes from './routes/categories.routes';
import cartRoutes from './routes/cart.routes';
import ordersRoutes from './routes/orders.routes';
import bonusRoutes from './routes/bonus.routes';
import usersRoutes from './routes/users.routes';
import pickupRoutes from './routes/pickup.routes';
import configRoutes from './routes/config.routes';
import deliveryRoutes from './routes/delivery.routes';
import supportRoutes from './routes/support.routes';
import promocodeRoutes from './routes/promocode.routes';
import adminRoutes from './routes/admin.routes';
import adminCatalogRoutes from './routes/admin-catalog.routes';
import { telegramAuthMiddleware } from './middlewares/telegram-auth';
import { isAdmin } from './middlewares/is-admin';
import { adminAuditLog } from './middlewares/admin-audit';
import { adminSecurityHeaders } from './middlewares/admin-security-headers';
import { readRateLimiter, writeRateLimiter, adminRateLimiter } from './middlewares/rate-limit';
import { testConnection } from '../database/connection';
import { testRedisConnection } from '../database/redis';

export function createApp(): Express {
  const app = express();

  // API must not be cached by clients/proxies: avoid 304/ETag issues in Mini App.
  // (Some Telegram/iOS webviews can behave unexpectedly with cached API responses.)
  app.disable('etag');
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  });

  const corsWhitelist = config.cors.origin;
  const originSchema = Joi.string().uri({ scheme: ['http', 'https'] });

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: ["'self'"],
          // Telegram Mini App can be embedded in Telegram clients/web.
          // Restrict to Telegram origins + own origin instead of same-origin only.
          frameAncestors: ["'self'", 'https://telegram.org', 'https://*.telegram.org', 'https://web.telegram.org'],
          objectSrc: ["'none'"],
        },
      },
      referrerPolicy: { policy: 'no-referrer' },
      // Telegram WebView compatibility: strict COOP/CORP can break embedded Mini App rendering.
      crossOriginResourcePolicy: false,
      crossOriginOpenerPolicy: false,
      // X-Frame-Options SAMEORIGIN breaks Telegram Mini App embedding.
      frameguard: false,
      hsts: config.nodeEnv === 'production',
    })
  );

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) {
          return callback(null, true);
        }
        const { error } = originSchema.validate(origin);
        if (error) {
          return callback(new ForbiddenError('Origin rejected'));
        }
        const allowed = corsWhitelist.some((allowedOrigin) =>
          typeof allowedOrigin === 'string'
            ? allowedOrigin === origin
            : allowedOrigin.test(origin)
        );
        if (!allowed) {
          return callback(new ForbiddenError('Origin not allowed'));
        }
        return callback(null, true);
      },
      credentials: true,
    })
  );

  // GET endpoint для проверки доступности webhook (Telegram может проверять через GET)
  app.get('/api/telegram/webhook', (req, res) => {
    logger.info('🔍 GET webhook check request', {
      userAgent: req.headers['user-agent'],
      ip: req.ip || req.connection.remoteAddress || req.headers['x-forwarded-for'],
    });
    res.status(200).json({ status: 'ok', message: 'Webhook endpoint is active' });
  });

  // Telegram Webhook endpoint (для fallback, если polling не работает)
  // ВАЖНО: Этот endpoint должен быть ДО express.json(), чтобы получить raw body
  // SECURITY: without secret_token webhook is trivially forgeable (e.g. fake payment_confirm).
  app.post('/api/telegram/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    const startTime = Date.now();

    const webhookSecret = config.telegram.webhookSecret;
    if (webhookSecret) {
      const received = req.headers['x-telegram-bot-api-secret-token'];
      if (received !== webhookSecret) {
        logger.warn('Webhook rejected: invalid or missing secret token', {
          hasHeader: !!received,
          path: req.path,
          ip: req.ip || req.headers['x-forwarded-for'],
        });
        res.status(403).send('Forbidden');
        return;
      }
    }

    // Отвечаем сразу, чтобы Telegram знал, что endpoint работает
    // Это критически важно - Telegram удаляет webhook, если не получает быстрый ответ
    res.status(200).send('OK');
    const responseTime = Date.now() - startTime;
    
    try {
      const userAgent = req.headers['user-agent'] || '';
      const ip = req.ip || req.connection.remoteAddress || req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || 'unknown';
      const isTelegramRequest = userAgent.includes('TelegramBot') || userAgent.includes('Telegram') || !userAgent;
      
      logger.info('📥 Webhook request received', {
        contentType: req.headers['content-type'],
        bodySize: req.body?.length || 0,
        hasBody: !!req.body,
        userAgent: userAgent || '(empty)',
        ip: ip,
        isTelegramRequest,
        responseTimeMs: responseTime,
        method: req.method,
        headers: {
          'x-forwarded-for': req.headers['x-forwarded-for'],
          'x-real-ip': req.headers['x-real-ip'],
        },
      });
      
      // Если тело пустое, это может быть тестовый запрос от Telegram
      if (!req.body || req.body.length === 0) {
        logger.info('✅ Empty webhook body received (Telegram test request) - responded OK');
        return; // Уже ответили OK, этого достаточно
      }
      
      const { getBot } = await import('../bot/bot');
      const bot = getBot();
      
      // Парсим JSON из raw body
      let update;
      try {
        const bodyString = req.body.toString();
        update = JSON.parse(bodyString);
      } catch (parseError) {
        // НЕ ЛОГИРОВАТЬ ПДн — 152-ФЗ. Тело может содержать текст сообщений пользователя.
        logger.error('❌ Failed to parse webhook body:', {
          error: parseError,
          bodyLength: req.body?.length,
        });
        return; // Уже ответили OK
      }
      
      // Проверяем, что это валидный update от Telegram
      if (!update || typeof update !== 'object' || !update.update_id) {
        logger.warn('⚠️ Invalid update format received', {
          hasUpdate: !!update,
          updateType: typeof update,
          updateId: update?.update_id,
        });
        return; // Уже ответили OK
      }
      
      logger.info('📥 Processing webhook update', {
        updateId: update.update_id,
        hasCallbackQuery: !!update.callback_query,
        callbackData: update.callback_query?.data,
        messageId: update.callback_query?.message?.message_id,
        chatId: update.callback_query?.message?.chat?.id,
        hasMessage: !!update.message,
        messageType: update.message?.text ? 'text' : update.message?.photo ? 'photo' : 'other',
        fromId: update.callback_query?.from?.id || update.message?.from?.id,
        username: update.callback_query?.from?.username || update.message?.from?.username,
      });
      
      // Обрабатываем update асинхронно (не блокируем ответ)
      // Важно: не ждем завершения обработки, чтобы не задерживать ответ
      bot.handleUpdate(update).catch((handleError) => {
        logger.error('❌ Error handling webhook update:', {
          error: handleError,
          errorMessage: handleError instanceof Error ? handleError.message : String(handleError),
          stack: handleError instanceof Error ? handleError.stack : undefined,
          updateId: update?.update_id,
        });
      });
      
      logger.info('✅ Webhook update queued for processing', { 
        updateId: update.update_id,
        totalResponseTimeMs: Date.now() - startTime,
      });
    } catch (error) {
      // НЕ ЛОГИРОВАТЬ ПДн — 152-ФЗ. body не логируем (могут быть сообщения пользователя).
      logger.error('❌ Webhook error:', {
        error,
        errorMessage: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
        bodyLength: req.body?.length,
        responseTimeMs: Date.now() - startTime,
      });
      // Ответ уже отправлен, просто логируем ошибку
    }
  });

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));
  app.use(requestIdMiddleware);
  app.use(requestLogger);
  app.use('/uploads', express.static(path.resolve(process.cwd(), 'uploads')));

  // HTTPS enforcement in production (152-FZ / security: ПДн только по защищённому каналу).
  // Доверяем заголовку x-forwarded-proto только когда он явно задан прокси (NGINX/Traefik).
  // Если proto !== https при явном proxy — редирект; если заголовок не передан — 403 (не угадываем).
  if (config.nodeEnv === 'production') {
    app.use((req, res, next) => {
      // HEALTHCHECK: allow internal Docker healthcheck without HTTPS/proxy headers.
      // /health содержит только { database, redis } без ПДн.
      if (req.path === '/health') {
        return next();
      }
      const forwardedProto = (req.header('x-forwarded-proto') || '').toLowerCase();
      const host = req.header('host');
      if (forwardedProto === 'https') {
        return next();
      }
      if (forwardedProto === 'http' && host) {
        return res.redirect(301, `https://${host}${req.url}`);
      }
      res.status(403).json({
        success: false,
        error: { message: 'HTTPS required. Request must be sent via HTTPS (proxy must set x-forwarded-proto: https).' },
      });
    });
  }

  // Health check. SECURITY: in production return ONLY { database, redis } — no error text, stack, host, query.
  app.get('/health', async (req, res) => {
    const isProduction = config.nodeEnv === 'production';
    let database = false;
    let redis = false;
    let databaseError: string | undefined;
    let redisError: string | undefined;

    try {
      database = await testConnection();
    } catch (err) {
      if (!isProduction) databaseError = err instanceof Error ? err.message : 'Unknown error';
    }

    try {
      redis = await testRedisConnection();
    } catch (err) {
      if (!isProduction) redisError = err instanceof Error ? err.message : 'Unknown error';
    }

    const isHealthy = database && redis;
    if (isProduction) {
      res.status(isHealthy ? 200 : 503).json({ database, redis });
    } else {
      const checks: Record<string, boolean | string | undefined> = {
        database,
        redis,
        timestamp: new Date().toISOString(),
        ...(databaseError && { databaseError }),
        ...(redisError && { redisError }),
      };
      res.status(isHealthy ? 200 : 503).json(checks);
    }
  });

  // API Routes
  app.use('/api/products', readRateLimiter, productsRoutes);
  app.use('/api/categories', readRateLimiter, categoriesRoutes);
  app.use('/api/cart', telegramAuthMiddleware, writeRateLimiter, cartRoutes);
  app.use('/api/orders', telegramAuthMiddleware, writeRateLimiter, ordersRoutes);
  app.use('/api/bonus', telegramAuthMiddleware, writeRateLimiter, bonusRoutes);
  app.use('/api/users', telegramAuthMiddleware, writeRateLimiter, usersRoutes);
  app.use('/api/pickup', telegramAuthMiddleware, writeRateLimiter, pickupRoutes);
  app.use('/api/support', telegramAuthMiddleware, writeRateLimiter, supportRoutes);
  app.use('/api/promocode', promocodeRoutes);
  app.use('/api/config', readRateLimiter, configRoutes);
  app.use('/api/delivery', readRateLimiter, deliveryRoutes);
  // CHANGE: admin security headers (CSP, X-Content-Type-Options, X-Frame-Options)
  app.use('/api/admin', telegramAuthMiddleware, isAdmin, adminSecurityHeaders, adminRateLimiter, adminAuditLog, readRateLimiter, adminRoutes);
  app.use('/api/admin/catalog', telegramAuthMiddleware, isAdmin, adminSecurityHeaders, adminRateLimiter, adminAuditLog, writeRateLimiter, adminCatalogRoutes);

  // Serve frontend static build if present (frontend собирается в образ backend при docker build)
  const staticPath = path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(staticPath)) {
    app.use(
      express.static(staticPath, {
        setHeaders: (res, filePath) => {
          const basename = filePath ? path.basename(filePath) : '';
          const ext = filePath ? path.extname(filePath).toLowerCase() : '';
          if (basename === 'index.html' || filePath?.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
          } else if (ext === '.js' || ext === '.css' || ext === '.mjs') {
            // После деплоя клиенты должны подхватывать новый бандл; не кэшировать надолго.
            res.setHeader('Cache-Control', 'max-age=0, must-revalidate');
          }
        },
      })
    );
    app.get('*', (req, res, next) => {
      if (
        req.path.startsWith('/api') ||
        req.path.startsWith('/bot') ||
        req.path.startsWith('/auth') ||
        req.path.startsWith('/webhook')
      ) {
        return next();
      }
      // После деплоя пользователи должны получать новый index.html (ссылки на новые чанки)
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      return res.sendFile(path.join(staticPath, 'index.html'));
    });
  }

  // 404 + errors
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
