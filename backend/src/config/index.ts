import dotenv from 'dotenv';
import { resolveTelegramBotApiProxyUrl } from '../lib/telegram-bot-api-transport';
import { customerData } from './customer-data';

dotenv.config({ path: process.env.ENV_FILE || undefined });

function toInt(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return null;
  return num;
}

function normalizeUrl(value: string | undefined | null): string {
  return String(value ?? '').trim().replace(/\/+$/, '');
}

function isNgrokUrl(value: string): boolean {
  return /ngrok/i.test(value);
}

const requiredInProduction = [
  'DB_HOST',
  'DB_PORT',
  'DB_USER',
  'DB_PASSWORD',
  'DB_NAME',
  'TELEGRAM_BOT_TOKEN',
  'API_URL',
  'WEBAPP_URL',
  'CORS_ORIGIN',
];

export const config = {
  // Server
  port: parseInt(process.env.BACKEND_PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  apiUrl: process.env.API_URL || 'http://localhost:3000',
  
  // Database
  database: {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    user: process.env.DB_USER || 'beriohabky',
    password: process.env.DB_PASSWORD || 'chvetyk_password',
    database: process.env.DB_NAME || 'beriohabky_db',
  },
  
  // Redis
  redis: {
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
  },
  
  // Telegram Bot
  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    /** Outbound proxy for `api.telegram.org` (SOCKS / HTTP(S)). Read at access time so tests can override env. */
    get botApiProxyUrl(): string | undefined {
      return resolveTelegramBotApiProxyUrl();
    },
    get webappUrl(): string {
      const rawWebappUrl = normalizeUrl(process.env.WEBAPP_URL);
      const apiUrl = normalizeUrl(process.env.API_URL);
      const fallback = apiUrl || 'http://localhost:5173';
      if (!rawWebappUrl) return fallback;

      // Guard against stale ngrok links in production (causes ERR_NGROK_3200 in Telegram buttons).
      if (process.env.NODE_ENV === 'production' && isNgrokUrl(rawWebappUrl)) {
        return fallback;
      }
      return rawWebappUrl;
    },
    /** TTL initData в секундах. Короткий TTL снижает риск replay-атак; 7 дней — меньше "истекла сессия" в Mini App.
     * В production рекомендуется явно задать INIT_DATA_TTL_SECONDS в .env под ваши требования безопасности. */
    initDataTtlSeconds: parseInt(process.env.INIT_DATA_TTL_SECONDS || '604800', 10) || 604800,
    /** Secret token для webhook. Обязателен в prod при использовании webhook — без него любой может слать поддельные update (payment_confirm и т.д.). */
    webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET || '',
  },
  
  // SECURITY: admin access restricted by telegram_id. Internal admin panel (Mini App /admin).
  // CHANGE: roles for future scaling — owner (full), manager (no XLSX export), viewer (read-only). Default single owner.
  admin: {
    get dashboardEnabled(): boolean {
      const raw = process.env.ADMIN_DASH ?? process.env.Admin_dash;
      if (raw == null) return true;
      return String(raw).toLowerCase() === 'true';
    },
    /** Simple admin list by telegram id. */
    get roles(): Array<{ id: string; role: 'owner' | 'manager' | 'viewer' }> {
      const rawRoles = process.env.ADMIN_TELEGRAM_ROLES || '';
      const parseRole = (value: string): 'owner' | 'manager' | 'viewer' | null => {
        const v = value.trim().toLowerCase();
        if (v === 'owner' || v === 'manager' || v === 'viewer') return v;
        return null;
      };
      if (rawRoles.trim().length > 0) {
        const parsed = rawRoles
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean)
          .map((part) => {
            const [idRaw, roleRaw] = part.split(':');
            const id = String(idRaw || '').trim();
            const role = parseRole(String(roleRaw || ''));
            if (!id || !role) return null;
            return { id, role };
          })
          .filter((entry): entry is { id: string; role: 'owner' | 'manager' | 'viewer' } => entry != null);
        if (parsed.length > 0) return parsed;
      }

      const raw = process.env.ADMIN_TELEGRAM_IDS || '67460775';
      return raw
        .split(',')
        .map((s) => s.trim())
        .filter((id) => id.length > 0)
        .map((id) => ({ id, role: 'owner' as const }));
    },
    /** Backward compat: flat list of telegram ids allowed to access admin. */
    get telegramIds(): string[] {
      return config.admin.roles.map((r) => r.id);
    },
    access: {
      get catalogTelegramIds(): string[] {
        return config.admin.telegramIds;
      },
      get mainTelegramIds(): string[] {
        return config.admin.telegramIds;
      },
    },
    // CHANGE: feature flags for admin UI blocks (cohorts, funnel, retention30, top10, avgInterval, exportXlsx, forecast)
    features: {
      cohorts: process.env.ADMIN_FEATURE_COHORTS !== 'false',
      funnel: process.env.ADMIN_FEATURE_FUNNEL !== 'false',
      retention30: process.env.ADMIN_FEATURE_RETENTION30 !== 'false',
      top10: process.env.ADMIN_FEATURE_TOP10 !== 'false',
      avgInterval: process.env.ADMIN_FEATURE_AVG_INTERVAL !== 'false',
      exportXlsx: process.env.ADMIN_FEATURE_EXPORT_XLSX !== 'false',
      forecast: process.env.ADMIN_FEATURE_FORECAST !== 'false',
    },
    // Paid modules for admin UI sections. Disabled by default until activated.
    modules: {
      get dashboard(): boolean {
        return config.admin.dashboardEnabled;
      },
      get users(): boolean {
        return config.admin.dashboardEnabled;
      },
      get export(): boolean {
        return config.admin.dashboardEnabled;
      },
      get forecast(): boolean {
        return config.admin.dashboardEnabled;
      },
      get marketing(): boolean {
        return config.admin.dashboardEnabled;
      },
      get promocodes(): boolean {
        return config.admin.dashboardEnabled;
      },
    },
    /** CHANGE: revenue alert — chat to send alerts (default: orders group). WoW/MoM drop % to trigger. */
    alertChatId: (() => {
      const v = process.env.ADMIN_ALERT_CHAT_ID;
      const n = v ? parseInt(v, 10) : NaN;
      return Number.isFinite(n) ? n : null;
    })(),
    /** WoW drop % to trigger alert (e.g. 20 = 20% drop week-over-week). */
    alertWowDropPercent: Math.max(0, parseInt(process.env.ADMIN_ALERT_WOW_DROP_PERCENT || '20', 10) || 20),
    /** MoM drop % to trigger alert. */
    alertMomDropPercent: Math.max(0, parseInt(process.env.ADMIN_ALERT_MOM_DROP_PERCENT || '25', 10) || 25),
    /** Daily report time (Europe/Moscow), e.g. "09:00". */
    dailyReportAt: process.env.ADMIN_DAILY_REPORT_AT || '09:00',
  },

  // Managers for notifications
  managers: {
    telegramIds: process.env.MANAGER_TELEGRAM_IDS 
      ? process.env.MANAGER_TELEGRAM_IDS.split(',').map(id => id.trim())
      : [],
    groupChatId: process.env.MANAGER_GROUP_CHAT_ID || customerData.managerGroupChatId,
  },

  // Orders moderation chat/topic (payments, receipts, approve/reject)
  orders: {
    groupChatId:
      toInt(process.env.ORDERS_GROUP_CHAT_ID) ||
      toInt(process.env.MANAGER_GROUP_CHAT_ID) ||
      toInt(customerData.managerGroupChatId) ||
      null,
    // Optional: forum topic id (message_thread_id) for "Заказы"
    threadId: toInt(process.env.ORDERS_THREAD_ID) || null,
  },

  // Support contacts
  support: {
    managerPhone: customerData.managerPhone,
    groupChatId:
      toInt(process.env.SUPPORT_GROUP_CHAT_ID) ||
      toInt(process.env.MANAGER_GROUP_CHAT_ID) ||
      toInt(customerData.managerGroupChatId) ||
      null,
    // Optional: forum topic id (message_thread_id) for "Поддержка клиентов"
    logThreadId: toInt(process.env.SUPPORT_LOG_THREAD_ID) || null,
    // For displaying timestamps in logs
    timeZone: process.env.SUPPORT_TIME_ZONE || 'Europe/Moscow',
  },

  // Broadcast (рассылка): managers post in a dedicated forum topic, bot forwards to all users.
  broadcast: {
    /** Supergroup chat_id where the broadcast topic exists (defaults to managers group). */
    groupChatId:
      toInt(process.env.BROADCAST_GROUP_CHAT_ID) ||
      toInt(process.env.MANAGER_GROUP_CHAT_ID) ||
      toInt(customerData.managerGroupChatId) ||
      null,
    /** Forum topic id (message_thread_id) used for broadcasts. */
    threadId: toInt(process.env.BROADCAST_THREAD_ID) || null,
    /** Throttle between user sends to reduce flood risk. */
    perUserDelayMs: parseInt(process.env.BROADCAST_PER_USER_DELAY_MS || '35', 10) || 35,
  },
  
  // CORS
  cors: {
    origin: process.env.CORS_ORIGIN?.split(',') || [
      'http://localhost:5173',
      'https://kyong-unsonorous-sceptically.ngrok-free.dev',
      /\.ngrok-free\.app$/,
      /\.ngrok-free\.dev$/,
      /\.ngrok\.io$/,
    ],
    credentials: true,
  },

  migrations: {
    enabled: process.env.RUN_MIGRATIONS !== 'false',
  },

  /** Трансграничная передача ПДн (152-ФЗ). true = партнёры/серверы могут быть вне РФ (напр. Posiflora, Floria). */
  dataTransferOutsideRF: process.env.DATA_TRANSFER_OUTSIDE_RF === 'true',

  // Safety flags for test orders and rollback. Default false — must be explicitly enabled.
  // Read at access time so tests can override via process.env.
  get testing() {
    return {
      allowTestOrders: process.env.ALLOW_TEST_ORDERS === 'true',
      allowE2eRollback: process.env.ALLOW_E2E_ROLLBACK === 'true',
    };
  },
};

function validateEnv(): void {
  if (!config.telegram.botToken) {
    throw new Error('TELEGRAM_BOT_TOKEN is required');
  }

  if (config.nodeEnv === 'production') {
    requiredInProduction.forEach((key) => {
      if (!process.env[key]) {
        throw new Error(`Environment variable ${key} is required in production`);
      }
    });
    if (!config.telegram.webhookSecret) {
      throw new Error(
        'TELEGRAM_WEBHOOK_SECRET is required in production. Refusing to start without webhook secret enforcement.'
      );
    }
  }

  // 152-ФЗ: ПДн хранятся только в зашифрованном виде. Ключи только из ENV — без них приложение не стартует.
  if (process.env.NODE_ENV !== 'test') {
    const { requirePiiEncryptionKey } = require('../services/crypto.service');
    requirePiiEncryptionKey();
  }
}

validateEnv();
