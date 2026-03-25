import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import adminRoutes from './admin.routes';
import { telegramAuthMiddleware } from '../middlewares/telegram-auth';
import { isAdmin } from '../middlewares/is-admin';
import { errorHandler } from '../middlewares/error-handler';

const { mockDbQuery } = vi.hoisted(() => ({
  mockDbQuery: vi.fn(async (sql: string) => {
  if (sql.includes("information_schema.tables")) return { rows: [{ exists: true }] };
  if (sql.includes("information_schema.columns")) {
    return { rows: [{ column_name: 'source' }, { column_name: 'initial_source' }, { column_name: 'last_source_param' }] };
  }
  if (sql.includes('FROM pg_indexes')) {
    return {
      rows: [
        { indexname: 'uq_telegram_start_payloads_telegram_id' },
        { indexname: 'idx_telegram_start_payloads_expires_at' },
        { indexname: 'idx_telegram_start_payloads_lookup_active' },
      ],
    };
  }
  if (sql.includes('FROM telegram_start_payloads')) {
    return {
      rows: [
        {
          pending_active: '2',
          pending_expired_unconsumed: '1',
          pending_consumed: '5',
          pending_fresh: '2',
          pending_expired: '1',
          pending_consumed_24h: '3',
        },
      ],
    };
  }
  if (sql.includes('FROM users')) {
    return {
      rows: [{ users_with_primary_source: '10', users_without_primary_source: '3', users_with_last_source_param: '11' }],
    };
  }
  return { rows: [] };
  }),
}));

vi.mock('../../database/connection', () => ({
  db: {
    query: mockDbQuery,
  },
}));

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/admin', telegramAuthMiddleware, isAdmin, adminRoutes);
  app.use(errorHandler);
  return app;
}

describe('admin diagnostics source attribution endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.ADMIN_DASH = 'true';
    process.env.ADMIN_TELEGRAM_ROLES = '100:owner,200:manager,300:viewer';
    process.env.API_URL = 'https://api.example.com';
    process.env.WEBAPP_URL = 'https://app.example.com';
  });

  it('returns 401 for unauthorized requests', async () => {
    const app = createTestApp();
    const res = await request(app).get('/api/admin/diagnostics/source-attribution');
    expect(res.status).toBe(401);
  });

  it('returns 200 for owner and manager', async () => {
    const app = createTestApp();
    const owner = await request(app)
      .get('/api/admin/diagnostics/source-attribution')
      .set('x-test-telegram-user', JSON.stringify({ id: 100, first_name: 'Owner' }));
    const manager = await request(app)
      .get('/api/admin/diagnostics/source-attribution')
      .set('x-test-telegram-user', JSON.stringify({ id: 200, first_name: 'Manager' }));
    expect(owner.status).toBe(200);
    expect(manager.status).toBe(200);
    expect(owner.body?.data?.checks?.pendingTableExists).toBe(true);
    expect(owner.body?.data?.diagnostics?.endpoint).toBe('/api/admin/diagnostics/source-attribution');
    expect(owner.body?.data?.diagnostics?.externalEntryPointsManualCheckRequired).toBe(true);
    expect(owner.body?.data?.diagnostics?.botfatherMenuCheckRequired).toBe(true);
  });

  it('returns 403 for viewer role', async () => {
    const app = createTestApp();
    const viewer = await request(app)
      .get('/api/admin/diagnostics/source-attribution')
      .set('x-test-telegram-user', JSON.stringify({ id: 300, first_name: 'Viewer' }));
    expect(viewer.status).toBe(403);
  });

  it('does not leak sensitive env/token values', async () => {
    process.env.TELEGRAM_BOT_TOKEN = 'secret-super-token';
    const app = createTestApp();
    const res = await request(app)
      .get('/api/admin/diagnostics/source-attribution')
      .set('x-test-telegram-user', JSON.stringify({ id: 100, first_name: 'Owner' }));
    expect(res.status).toBe(200);
    const payload = JSON.stringify(res.body);
    expect(payload.includes('secret-super-token')).toBe(false);
    expect(payload.includes('TELEGRAM_BOT_TOKEN')).toBe(false);
  });

  it('returns drift flags when API and WEBAPP hosts mismatch', async () => {
    process.env.API_URL = 'https://api.one.example.com';
    process.env.WEBAPP_URL = 'https://app.two.example.com';
    const app = createTestApp();
    const res = await request(app)
      .get('/api/admin/diagnostics/source-attribution')
      .set('x-test-telegram-user', JSON.stringify({ id: 100, first_name: 'Owner' }));
    expect(res.status).toBe(200);
    expect(res.body?.data?.diagnostics?.driftDetected).toBe(true);
    expect(Array.isArray(res.body?.data?.diagnostics?.driftSummary?.warnings)).toBe(true);
    expect(res.body?.data?.checks?.hasAllCriticalIndexes).toBe(true);
    expect(res.body?.data?.diagnostics?.manualActionRequired).toBe(true);
    expect(typeof res.body?.data?.counters?.pendingConsumedLast24h).toBe('number');
    expect(Array.isArray(res.body?.data?.diagnostics?.operatorHints)).toBe(true);
  });
});
