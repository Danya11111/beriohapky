import dotenv from 'dotenv';
import { customerData } from './customer-data';

dotenv.config();

function parseCommaSeparatedIds(raw: string | undefined | null): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function toInt(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return null;
  return num;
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
    webappUrl: process.env.WEBAPP_URL || 'http://localhost:5173',
    /** TTL initData в секундах. Короткий TTL снижает риск replay-атак; 7 дней — меньше "истекла сессия" в Mini App.
     * В production рекомендуется явно задать INIT_DATA_TTL_SECONDS в .env под ваши требования безопасности. */
    initDataTtlSeconds: parseInt(process.env.INIT_DATA_TTL_SECONDS || '604800', 10) || 604800,
    /** Secret token для webhook. Обязателен в prod при использовании webhook — без него любой может слать поддельные update (payment_confirm и т.д.). */
    webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET || '',
  },
  
  // SECURITY: admin access restricted by telegram_id. Internal admin panel (Mini App /admin).
  // CHANGE: roles for future scaling — owner (full), manager (no XLSX export), viewer (read-only). Default single owner.
  admin: {
    /** Parsed as "id" or "id:role". role in owner|manager|viewer; default owner. */
    get roles(): Array<{ id: string; role: 'owner' | 'manager' | 'viewer' }> {
      const raw = process.env.ADMIN_TELEGRAM_IDS || process.env.ADMIN_ROLES || '67460775';
      type AdminRole = 'owner' | 'manager' | 'viewer';
      return raw.split(',').map((s): { id: string; role: AdminRole } => {
        const t = s.trim();
        const [id, roleRaw] = t.includes(':') ? t.split(':').map((x) => x.trim()) : [t, 'owner'];
        const role: AdminRole = roleRaw === 'manager' || roleRaw === 'viewer' ? roleRaw : 'owner';
        return { id, role };
      }).filter((r) => r.id.length > 0);
    },
    /** Backward compat: flat list of telegram ids allowed to access admin. */
    get telegramIds(): string[] {
      return config.admin.roles.map((r) => r.id);
    },
    // Access lists for admin sections (comma-separated Telegram IDs in .env)
    // - ADMIN_ACCESS_CATALOG_TELEGRAM_IDS: who can open /api/admin/catalog and Catalog tab
    // - ADMIN_ACCESS_MAIN_TELEGRAM_IDS: who can open /api/admin/* (dashboard/users/export/forecast)
    access: {
      get catalogTelegramIds(): string[] {
        const raw = process.env.ADMIN_ACCESS_CATALOG_TELEGRAM_IDS;
        // IMPORTANT: empty string means "no access for anyone".
        // Fallback to common ADMIN_TELEGRAM_IDS only when variable is absent.
        if (raw === undefined) return config.admin.telegramIds;
        return parseCommaSeparatedIds(raw);
      },
      get mainTelegramIds(): string[] {
        const raw = process.env.ADMIN_ACCESS_MAIN_TELEGRAM_IDS;
        // IMPORTANT: empty string means "no access for anyone".
        // Fallback to common ADMIN_TELEGRAM_IDS only when variable is absent.
        if (raw === undefined) return config.admin.telegramIds;
        return parseCommaSeparatedIds(raw);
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
      dashboard: process.env.ADMIN_MODULE_DASHBOARD === 'true',
      users: process.env.ADMIN_MODULE_USERS === 'true',
      export: process.env.ADMIN_MODULE_EXPORT === 'true',
      forecast: process.env.ADMIN_MODULE_FORECAST === 'true',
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
  }

  // 152-ФЗ: ПДн хранятся только в зашифрованном виде. Ключи только из ENV — без них приложение не стартует.
  if (process.env.NODE_ENV !== 'test') {
    const { requirePiiEncryptionKey } = require('../services/crypto.service');
    requirePiiEncryptionKey();
  }
}

validateEnv();
