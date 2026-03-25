/**
 * Internal admin panel API. SECURITY: admin access restricted by telegram_id.
 * All marketing metrics calculated server-side.
 */

import { Request, Response } from 'express';
import { config } from '../../config';
import { db } from '../../database/connection';
import { buildSuccessResponse, buildErrorResponse } from '../utils/response';
import { ForbiddenError, ValidationError } from '../../utils/errors';
import { decrypt, piiSearchHash } from '../../services/crypto.service';
import { normalizePhone } from '../../utils/phone';
import { logger } from '../../utils/logger';
import {
  getAvgOrderIntervalDays,
  getClientsWithoutOrdersPercent,
  getCohortAnalysis,
  getFunnel,
  getPeriodMetrics,
  getPreviousPeriodRange,
  getRepeatBuyersPercentPaid,
  getRetention30Days,
  getRetention7Days,
  getTop10Clients,
} from '../../services/admin-analytics.service';
import { getSnapshotByDate } from '../../services/admin-snapshot.service';
import { getRevenueForecast } from '../../services/revenue-forecast.service';
import { getDailyReportPreview } from '../../services/admin-daily-report.service';
import { NotFoundError } from '../../utils/errors';
import { customerData } from '../../config/customer-data';
import { buildTelegramStartLink } from '../../utils/telegram-links';
import { buildAttributionOperationalSummary } from '../../services/attribution-operational-summary.service';
import { getAttributionPendingCleanupStatus } from '../../services/attribution-maintenance.service';
import { ADMIN_PERMISSIONS } from '../../config/admin-permissions';

const VALID_ORDERS_WHERE = ` AND created_at <= NOW() AND total >= 0 AND status IS NOT NULL`;
const PAID_ORDERS_WHERE =
  VALID_ORDERS_WHERE +
  ` AND (payment_status IN ('confirmed', 'paid') OR status IN ('completed', 'delivered', 'shipped', 'in_delivery', 'ready'))`;
const PAID_ORDERS_SUB = ` AND o.created_at <= NOW() AND o.total >= 0 AND o.status IS NOT NULL AND (o.payment_status IN ('confirmed', 'paid') OR o.status IN ('completed', 'delivered', 'shipped', 'in_delivery', 'ready'))`;

const USER_SORT_FIELDS = ['created_at', 'total_sum', 'order_count', 'bonus_balance'] as const;
type UserSortField = (typeof USER_SORT_FIELDS)[number];
type PaidAdminModule = keyof typeof config.admin.modules;

function assertModuleEnabled(moduleKey: PaidAdminModule): void {
  if (!config.admin.modules[moduleKey]) {
    throw new ForbiddenError(`Admin module "${moduleKey}" is disabled`);
  }
}

interface UserRow {
  id: number;
  telegram_id: string;
  telegram_username: string | null;
  name_enc: string | null;
  phone_enc: string | null;
  bonus_balance: string;
  created_at: Date;
  source: string | null;
  order_count: string;
  total_sum: string;
}

interface UserReportRow extends UserRow {
  order_count_paid: string;
  total_paid: string;
  paid_cogs: string;
  gross_profit: string;
  gross_margin_percent: string;
}

interface AdminActionLogRow {
  id: string;
  admin_telegram_id: string | null;
  admin_role: string | null;
  method: string;
  path: string;
  action_type: string | null;
  entity_type: string | null;
  entity_id: string | null;
  entity_label: string | null;
  reason: string | null;
  change_summary: string | null;
  status: string;
  status_code: number;
  duration_ms: number | null;
  created_at: Date;
}

interface UserDetailsRow {
  id: number;
  telegram_id: string;
  telegram_username: string | null;
  name_enc: string | null;
  phone_enc: string | null;
  bonus_balance: string;
  created_at: Date;
  source: string | null;
}

export const adminController = {
  /** GET /api/admin/audit-log?actionType=&entityType=&from=&to=&q=&limit= */
  async getAuditLog(req: Request, res: Response): Promise<void> {
    const actionType = typeof req.query.actionType === 'string' ? req.query.actionType.trim() : '';
    const entityType = typeof req.query.entityType === 'string' ? req.query.entityType.trim() : '';
    const from = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const to = typeof req.query.to === 'string' ? req.query.to.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const beforeId = typeof req.query.beforeId === 'string' ? req.query.beforeId.trim() : '';
    const limit = Math.min(200, Math.max(10, parseInt(String(req.query.limit || '50'), 10) || 50));

    const params: unknown[] = [];
    const where: string[] = [];
    if (actionType) {
      params.push(actionType);
      where.push(`action_type = $${params.length}`);
    }
    if (entityType) {
      params.push(entityType);
      where.push(`entity_type = $${params.length}`);
    }
    if (from) {
      params.push(from);
      where.push(`created_at >= $${params.length}::timestamptz`);
    }
    if (to) {
      params.push(to);
      where.push(`created_at <= $${params.length}::timestamptz`);
    }
    if (q) {
      params.push(`%${q.replace(/%/g, '\\%')}%`);
      where.push(`(
        COALESCE(action_type, '') ILIKE $${params.length}
        OR COALESCE(entity_type, '') ILIKE $${params.length}
        OR COALESCE(entity_id, '') ILIKE $${params.length}
        OR COALESCE(entity_label, '') ILIKE $${params.length}
        OR COALESCE(reason, '') ILIKE $${params.length}
        OR COALESCE(admin_telegram_id::text, '') ILIKE $${params.length}
      )`);
    }
    if (beforeId && /^\d+$/.test(beforeId)) {
      params.push(beforeId);
      where.push(`id < $${params.length}::bigint`);
    }
    params.push(limit);
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const result = await db.query<AdminActionLogRow>(
      `SELECT id, admin_telegram_id::text, admin_role, method, path, action_type, entity_type, entity_id, entity_label, reason, change_summary, status, status_code, duration_ms, created_at
       FROM admin_action_logs
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT $${params.length}`,
      params
    );
    res.json(
      buildSuccessResponse({
        items: result.rows.map((row) => ({
          id: row.id,
          actorTelegramId: row.admin_telegram_id,
          role: row.admin_role,
          actionType: row.action_type,
          entityType: row.entity_type,
          entityId: row.entity_id,
          entityLabel: row.entity_label,
          reason: row.reason,
          changeSummary: row.change_summary,
          status: row.status,
          statusCode: row.status_code,
          durationMs: row.duration_ms,
          method: row.method,
          path: row.path,
          createdAt: row.created_at.toISOString(),
        })),
        pageInfo: {
          limit,
          hasMore: result.rows.length >= limit,
          nextBeforeId: result.rows.length > 0 ? result.rows[result.rows.length - 1].id : null,
        },
      })
    );
  },

  /** GET /api/admin/attribution-health — read-only attribution diagnostics for production support. */
  async getAttributionHealth(req: Request, res: Response): Promise<void> {
    assertModuleEnabled('dashboard');
    const [tableRows, columnRows, indexRows, pendingStats, sourceStats] = await Promise.all([
      db.query<{ exists: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.tables
           WHERE table_schema = 'public' AND table_name = 'telegram_start_payloads'
         ) AS exists`
      ),
      db.query<{ column_name: string }>(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'users'
           AND column_name IN ('source', 'initial_source', 'last_source_param')`
      ),
      db.query<{ indexname: string }>(
        `SELECT indexname
         FROM pg_indexes
         WHERE schemaname = 'public'
           AND tablename = 'telegram_start_payloads'`
      ),
      db.query<{
        pending_active: string;
        pending_expired_unconsumed: string;
        pending_consumed: string;
        pending_fresh: string;
        pending_expired: string;
        pending_consumed_24h: string;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE consumed_at IS NULL AND expires_at > NOW())::text AS pending_active,
           COUNT(*) FILTER (WHERE consumed_at IS NULL AND expires_at <= NOW())::text AS pending_expired_unconsumed,
           COUNT(*) FILTER (WHERE consumed_at IS NOT NULL)::text AS pending_consumed,
           COUNT(*) FILTER (WHERE consumed_at IS NULL AND expires_at > NOW())::text AS pending_fresh,
           COUNT(*) FILTER (WHERE consumed_at IS NULL AND expires_at <= NOW())::text AS pending_expired,
           COUNT(*) FILTER (WHERE consumed_at IS NOT NULL AND consumed_at > NOW() - INTERVAL '24 hours')::text AS pending_consumed_24h
         FROM telegram_start_payloads`
      ),
      db.query<{
        users_with_primary_source: string;
        users_without_primary_source: string;
        users_with_last_source_param: string;
      }>(
        `SELECT
           COUNT(*) FILTER (WHERE source IS NOT NULL AND source <> 'telegram_bot')::text AS users_with_primary_source,
           COUNT(*) FILTER (WHERE source IS NULL OR source = 'telegram_bot')::text AS users_without_primary_source,
           COUNT(*) FILTER (WHERE last_source_param IS NOT NULL)::text AS users_with_last_source_param
         FROM users`
      ),
    ]);
    const attributionSummary = buildAttributionOperationalSummary({
      apiUrl: config.apiUrl,
      webappUrl: config.telegram.webappUrl,
      botUsername: (customerData as any)?.trafficSources?.botUsername ?? '',
      nodeEnv: config.nodeEnv,
      corsOrigins: config.cors.origin,
    });
    const cleanupStatus = getAttributionPendingCleanupStatus();
    const pendingIndexes = indexRows.rows.map((r) => r.indexname).sort();
    const hasAllCriticalIndexes = [
      'uq_telegram_start_payloads_telegram_id',
      'idx_telegram_start_payloads_expires_at',
      'idx_telegram_start_payloads_lookup_active',
    ].every((name) => pendingIndexes.includes(name));

    res.json(
      buildSuccessResponse({
        status: attributionSummary.driftSummary.errorsCount > 0 ? 'degraded' : 'ok',
        checks: {
          pendingTableExists: tableRows.rows[0]?.exists === true,
          usersAttributionColumns: columnRows.rows.map((r) => r.column_name).sort(),
          pendingIndexes,
          hasAllCriticalIndexes,
        },
        counters: {
          pendingActive: parseInt(pendingStats.rows[0]?.pending_active ?? '0', 10) || 0,
          pendingExpiredUnconsumed: parseInt(pendingStats.rows[0]?.pending_expired_unconsumed ?? '0', 10) || 0,
          pendingConsumed: parseInt(pendingStats.rows[0]?.pending_consumed ?? '0', 10) || 0,
          pendingFreshCount: parseInt(pendingStats.rows[0]?.pending_fresh ?? '0', 10) || 0,
          pendingExpiredCount: parseInt(pendingStats.rows[0]?.pending_expired ?? '0', 10) || 0,
          pendingConsumedLast24h: parseInt(pendingStats.rows[0]?.pending_consumed_24h ?? '0', 10) || 0,
          usersWithPrimarySource: parseInt(sourceStats.rows[0]?.users_with_primary_source ?? '0', 10) || 0,
          usersWithoutPrimarySource: parseInt(sourceStats.rows[0]?.users_without_primary_source ?? '0', 10) || 0,
          usersWithLastSourceParam: parseInt(sourceStats.rows[0]?.users_with_last_source_param ?? '0', 10) || 0,
        },
        diagnostics: {
          endpoint: '/api/admin/diagnostics/source-attribution',
          driftSummary: attributionSummary.driftSummary,
          driftDetected: attributionSummary.driftSummary.errorsCount + attributionSummary.driftSummary.warningsCount > 0,
          envSanityFlags: attributionSummary.sanityFlags,
          manualActionRequired: attributionSummary.driftSummary.manualActionRequired,
          externalEntryPointsManualCheckRequired: true,
          botfatherMenuCheckRequired: true,
          deployConfigReviewRequired: true,
          expectedCriticalIndexes: [
            'uq_telegram_start_payloads_telegram_id',
            'idx_telegram_start_payloads_expires_at',
            'idx_telegram_start_payloads_lookup_active',
          ],
          cleanupStatus,
          operatorHints: [
            'If source is missing, first compare startup summary drift with this endpoint driftSummary.',
            'If driftSummary is clean, verify BotFather menu URL and Telegram client reopen/cache behavior manually.',
            'Use user_init_attribution and deeplink_payload_received logs to distinguish no_source_available vs source_preserved.',
          ],
          anomalyHints: {
            pendingExpiredHigh: (parseInt(pendingStats.rows[0]?.pending_expired ?? '0', 10) || 0) > 100,
            cleanupFailingRecently: Boolean(cleanupStatus.lastCleanupFailedAt),
            driftErrorsPresent: attributionSummary.driftSummary.errorsCount > 0,
          },
          sourceClickDedupe: {
            implemented: false,
            reason: 'not_configured_in_project',
          },
          notes: [
            'No secrets or raw env values are returned.',
            'BotFather menu URL cannot be auto-verified from backend; check startup checklist logs.',
            'Endpoint is read-only and reflects backend-visible state only.',
          ],
        },
      })
    );
  },

  /** GET /api/admin/users?from=&to=&source=&page=&limit=&sortBy=&sortOrder=&search= */
  async getUsers(req: Request, res: Response): Promise<void> {
    assertModuleEnabled('users');
    const from = typeof req.query.from === 'string' ? req.query.from.trim() : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to.trim() : undefined;
    const source = typeof req.query.source === 'string' ? req.query.source.trim() : undefined;
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '20'), 10) || 20));
    const offset = (page - 1) * limit;
    const sortByRaw = typeof req.query.sortBy === 'string' ? req.query.sortBy.trim() : '';
    const sortBy: UserSortField = USER_SORT_FIELDS.includes(sortByRaw as UserSortField)
      ? (sortByRaw as UserSortField)
      : 'created_at';
    const sortOrder = req.query.sortOrder === 'asc' ? 'asc' : 'desc';
    const searchRaw = typeof req.query.search === 'string' ? req.query.search.trim() : (typeof req.query.q === 'string' ? req.query.q.trim() : '');
    // CHANGE: limit search length to prevent filter brute-force
    const SEARCH_MAX_LENGTH = 100;
    const searchBounded = searchRaw.length > SEARCH_MAX_LENGTH ? searchRaw.slice(0, SEARCH_MAX_LENGTH) : searchRaw;
    // CHANGE: use searchBounded for hash so length cap applies to phone lookup too (audit)
    const phoneSearchHash = searchBounded && /^\d[\d\s\-+()]*$/.test(searchBounded.replace(/\s/g, ''))
      ? piiSearchHash('phone', normalizePhone(searchBounded))
      : null;
    const searchPattern = searchBounded ? `%${searchBounded.replace(/%/g, '\\%')}%` : null;

    const parseDate = (s: string): string | null => {
      if (!s || typeof s !== 'string') return null;
      const t = s.trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
      const parsed = Date.parse(t);
      if (Number.isNaN(parsed)) return null;
      const d = new Date(parsed);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const fromDate = from ? parseDate(from) : null;
    const toDate = to ? parseDate(to) : null;

    try {
    const searchCondition =
      !phoneSearchHash && !searchPattern
        ? ''
        : searchPattern && !phoneSearchHash
          ? ` AND (u.telegram_username ILIKE $4)`
          : phoneSearchHash && !searchPattern
            ? ` AND (u.phone_search_hash = $5)`
            : ` AND (u.phone_search_hash = $5 OR u.telegram_username ILIKE $4)`;
    const countParams: (string | null)[] =
      searchCondition === ''
        ? [fromDate ?? null, toDate ?? null, source || null]
        : [fromDate ?? null, toDate ?? null, source || null, searchPattern ?? null, phoneSearchHash ?? null];
    const countSql = `SELECT COUNT(*) AS count FROM users u
       WHERE ($1::date IS NULL OR u.created_at::date >= $1::date)
         AND ($2::date IS NULL OR u.created_at::date <= $2::date)
         AND ($3::text IS NULL OR $3 = '' OR (
           SELECT o.source FROM orders o WHERE o.user_id = u.id ORDER BY o.created_at ASC LIMIT 1
         ) = $3)${searchCondition}`;
    const countResult = await db.query<{ count: string }>(countSql, countParams as string[]);
    const total = parseInt(countResult.rows[0]?.count ?? '0', 10);

    const orderCol = sortBy === 'bonus_balance' ? 'bonus_balance' : sortBy;
    const orderDir = sortOrder.toUpperCase();
    const searchConditionList = searchCondition.replace('$4', '$6').replace('$5', '$7');
    const listParams: (string | number | null)[] =
      searchConditionList === ''
        ? [fromDate ?? null, toDate ?? null, source || null, limit, offset]
        : [fromDate ?? null, toDate ?? null, source || null, limit, offset, searchPattern ?? null, phoneSearchHash ?? null];
    const listSql = `WITH u_agg AS (
         SELECT u.id, u.telegram_id, u.telegram_username, u.name AS name_enc, u.phone AS phone_enc,
                u.bonus_balance::text, u.created_at,
                (SELECT o.source FROM orders o WHERE o.user_id = u.id ORDER BY o.created_at ASC LIMIT 1) AS source,
                (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) AS order_count,
                (SELECT COALESCE(SUM(o.total), 0) FROM orders o WHERE o.user_id = u.id) AS total_sum
         FROM users u
         WHERE ($1::date IS NULL OR u.created_at::date >= $1::date)
           AND ($2::date IS NULL OR u.created_at::date <= $2::date)
           AND ($3::text IS NULL OR $3 = '' OR (
             SELECT o.source FROM orders o WHERE o.user_id = u.id ORDER BY o.created_at ASC LIMIT 1
           ) = $3)${searchConditionList}
       )
       SELECT id, telegram_id, telegram_username, name_enc, phone_enc, bonus_balance, created_at, source,
              order_count::text, total_sum::text
       FROM u_agg
       ORDER BY ${orderCol} ${orderDir} NULLS LAST
       LIMIT $4 OFFSET $5`;
    const result = await db.query<UserRow>(listSql, listParams as (string | number)[]);

    const users = result.rows.map((row) => {
      let name: string | null = null;
      let phone: string | null = null;
      try {
        name = decrypt(row.name_enc);
        phone = decrypt(row.phone_enc);
      } catch (e) {
        logger.warn('Admin users: decrypt failed', { userId: row.id });
      }
      const createdAt = row.created_at != null && typeof row.created_at === 'object' && 'toISOString' in row.created_at
        ? (row.created_at as Date).toISOString()
        : String(row.created_at ?? '');
      return {
        id: row.id,
        name,
        phone,
        telegramUsername: row.telegram_username,
        telegramId: row.telegram_id,
        createdAt,
        source: row.source,
        orderCount: parseInt(row.order_count, 10) || 0,
        totalSum: parseFloat(row.total_sum) || 0,
        bonusBalance: parseFloat(row.bonus_balance) || 0,
      };
    });

    res.json(
      buildSuccessResponse(users, {
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit) || 1,
        },
      })
    );
    } catch (err) {
      logger.error('Admin getUsers failed', { err });
      res.status(500).json(buildErrorResponse('Ошибка загрузки списка пользователей'));
    }
  },

  /** GET /api/admin/users/:id — operator details for a specific user. */
  async getUserDetails(req: Request, res: Response): Promise<void> {
    assertModuleEnabled('users');
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      throw new ValidationError('Invalid user id');
    }
    const userResult = await db.query<UserDetailsRow>(
      `SELECT u.id, u.telegram_id::text, u.telegram_username, u.name AS name_enc, u.phone AS phone_enc,
              u.bonus_balance::text, u.created_at,
              (SELECT o.source FROM orders o WHERE o.user_id = u.id ORDER BY o.created_at ASC LIMIT 1) AS source
       FROM users u
       WHERE u.id = $1
       LIMIT 1`,
      [id]
    );
    if (!userResult.rowCount) {
      throw new NotFoundError('User not found');
    }
    const row = userResult.rows[0];
    const ordersAgg = await db.query<{ order_count: string; total_sum: string; paid_count: string; paid_sum: string; last_order_at: Date | null }>(
      `SELECT
         COUNT(*)::text AS order_count,
         COALESCE(SUM(total), 0)::text AS total_sum,
         COUNT(*) FILTER (WHERE payment_status IN ('confirmed', 'paid') OR status IN ('completed', 'delivered', 'shipped', 'in_delivery', 'ready'))::text AS paid_count,
         COALESCE(SUM(total) FILTER (WHERE payment_status IN ('confirmed', 'paid') OR status IN ('completed', 'delivered', 'shipped', 'in_delivery', 'ready')), 0)::text AS paid_sum,
         MAX(created_at) AS last_order_at
       FROM orders
       WHERE user_id = $1`,
      [id]
    );
    const recentOrders = await db.query<{ id: number; status: string | null; payment_status: string | null; total: string; created_at: Date }>(
      `SELECT id, status, payment_status, total::text, created_at
       FROM orders
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 8`,
      [id]
    );
    let name: string | null = null;
    let phone: string | null = null;
    try {
      name = decrypt(row.name_enc);
      phone = decrypt(row.phone_enc);
    } catch {
      name = null;
      phone = null;
    }
    const agg = ordersAgg.rows[0];
    res.json(
      buildSuccessResponse({
        id: row.id,
        telegramId: row.telegram_id,
        telegramUsername: row.telegram_username,
        name,
        phone,
        source: row.source,
        bonusBalance: parseFloat(row.bonus_balance) || 0,
        createdAt: row.created_at.toISOString(),
        orderCount: parseInt(agg?.order_count ?? '0', 10) || 0,
        totalSum: parseFloat(agg?.total_sum ?? '0') || 0,
        paidOrderCount: parseInt(agg?.paid_count ?? '0', 10) || 0,
        paidTotalSum: parseFloat(agg?.paid_sum ?? '0') || 0,
        lastOrderAt: agg?.last_order_at ? agg.last_order_at.toISOString() : null,
        recentOrders: recentOrders.rows.map((order) => ({
          id: order.id,
          status: order.status,
          paymentStatus: order.payment_status,
          total: parseFloat(order.total) || 0,
          createdAt: order.created_at.toISOString(),
        })),
      })
    );
  },

  /** GET /api/admin/config — feature flags and role for UI (no PII). */
  getConfig(req: Request, res: Response): void {
    const access = (req as Request & { adminAccess?: { catalog: boolean; main: boolean } }).adminAccess ?? {
      catalog: false,
      main: false,
    };
    res.json(
      buildSuccessResponse({
        features: config.admin.features,
        modules: config.admin.modules,
        dashboardEnabled: config.admin.dashboardEnabled,
        access,
        permissions: req.adminPermissions ?? [],
        trafficLinks: (customerData as any).trafficSources
          ? (customerData as any).trafficSources.sources.map((s: { code: string; label: string; hint?: string }) => ({
              code: s.code,
              label: s.label,
              hint: s.hint || '',
              url: buildTelegramStartLink((customerData as any).trafficSources.botUsername, s.code),
            }))
          : [],
      })
    );
  },

  /** GET /api/admin/daily-report-preview?date= — dry-run: report summary (no PII, no send). */
  async getDailyReportPreview(req: Request, res: Response): Promise<void> {
    assertModuleEnabled('dashboard');
    const dateStr = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const yesterday = (() => {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      return d.toISOString().slice(0, 10);
    })();
    const dateYmd = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : yesterday;
    const data = await getDailyReportPreview(dateYmd);
    res.json(buildSuccessResponse(data));
  },

  /** GET /api/admin/forecast?from=&to=&horizon=7|14|30 — forecast series + bands. CHANGE: feature flag + viewer read-only. */
  async getForecast(req: Request, res: Response): Promise<void> {
    assertModuleEnabled('forecast');
    if (!config.admin.features.forecast) {
      throw new ForbiddenError('Forecast feature is disabled');
    }
    const horizonRaw = typeof req.query.horizon === 'string' ? req.query.horizon : '7';
    const hNum = parseInt(horizonRaw, 10);
    const horizon = [1, 7, 14, 30].includes(hNum)
      ? (hNum as 1 | 7 | 14 | 30)
      : 7;
    const data = await getRevenueForecast(horizon);
    res.json(buildSuccessResponse(data));
  },

  /** GET /api/admin/analytics/snapshot?date=YYYY-MM-DD — optional historical snapshot. */
  async getSnapshot(req: Request, res: Response): Promise<void> {
    assertModuleEnabled('dashboard');
    const dateStr = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      throw new ValidationError('Query date (YYYY-MM-DD) is required');
    }
    const data = await getSnapshotByDate(dateStr);
    if (!data) {
      throw new NotFoundError('Snapshot not found for this date');
    }
    res.json(buildSuccessResponse(data));
  },

  /** GET /api/admin/analytics?from=&to=&period=all — period-scoped paid metrics when from/to set. */
  async getAnalytics(req: Request, res: Response): Promise<void> {
    assertModuleEnabled('dashboard');
    const from = typeof req.query.from === 'string' ? req.query.from.trim() : undefined;
    const to = typeof req.query.to === 'string' ? req.query.to.trim() : undefined;
    const periodAll = req.query.period === 'all';
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString().slice(0, 10);
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    let fromDate = from && !isNaN(Date.parse(from)) ? from : null;
    let toDate = to && !isNaN(Date.parse(to)) ? to : null;

    if (periodAll) {
      const minRow = await db.query<{ d: string }>(
        `SELECT MIN(created_at)::date::text AS d FROM users WHERE created_at IS NOT NULL`
      );
      const minStr = minRow.rows[0]?.d;
      fromDate = minStr && /^\d{4}-\d{2}-\d{2}$/.test(minStr) ? minStr : todayStart;
      toDate = todayStart;
    } else if (!fromDate || !toDate) {
      fromDate = thirtyDaysAgo;
      toDate = todayStart;
    }

    const metricsResult = await db.query<{
      new_today: string;
      new_7: string;
      new_30: string;
      new_period: string;
      user_count: string;
    }>(
      `WITH period AS (
         SELECT
           (SELECT COUNT(*) FROM users WHERE created_at::date = $1) AS new_today,
           (SELECT COUNT(*) FROM users WHERE created_at::date >= $2) AS new_7,
           (SELECT COUNT(*) FROM users WHERE created_at::date >= $3) AS new_30,
           (SELECT COUNT(*) FROM users WHERE created_at::date >= $4::date AND created_at::date <= $5::date) AS new_period,
           (SELECT COUNT(*) FROM users) AS user_count
       )
       SELECT * FROM period`,
      [todayStart, sevenDaysAgo, thirtyDaysAgo, fromDate, toDate]
    );
    const m = metricsResult.rows[0];
    const newToday = parseInt(m?.new_today ?? '0', 10);
    const new7 = parseInt(m?.new_7 ?? '0', 10);
    const new30 = parseInt(m?.new_30 ?? '0', 10);
    const newPeriod = parseInt(m?.new_period ?? '0', 10);
    const userCount = parseInt(m?.user_count ?? '0', 10);

    const periodMetrics = await getPeriodMetrics(fromDate, toDate);
    const totalRevenue = periodMetrics?.revenue ?? 0;
    const cogs = periodMetrics?.cogs ?? 0;
    const grossProfit = periodMetrics?.grossProfit ?? 0;
    const grossMarginPercent = periodMetrics?.grossMarginPercent ?? 0;
    const orderCount = periodMetrics?.orderCount ?? 0;
    const activeClientsPeriod = periodMetrics?.activeClients ?? 0;
    const avgCheck = orderCount > 0 ? totalRevenue / orderCount : 0;
    const arpu = activeClientsPeriod > 0 ? totalRevenue / activeClientsPeriod : 0;

    const isSingleDay = fromDate === toDate;
    const periodStart = fromDate!;
    const periodEnd = toDate!;

    let usersGrowth: { date: string; count: number }[];
    let revenueByDay: { date: string; total: number }[];
    let avgCheckByDay: { date: string; avgCheck: number; orderCount: number }[];

    if (isSingleDay) {
      const bucketExpr = `to_char(
        date_trunc('day', (created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Moscow')
        + (floor(EXTRACT(HOUR FROM (created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Moscow') / 2) * 2 || ' hours')::interval,
        'YYYY-MM-DD"T"HH24'
      )`;
      const usersGrowth2h = await db.query<{ date: string; count: string }>(
        `SELECT ${bucketExpr} AS date, COUNT(*)::text AS count
         FROM users
         WHERE created_at::date >= $1::date AND created_at::date <= $2::date
         GROUP BY 1 ORDER BY 1`,
        [periodStart, periodEnd]
      );
      usersGrowth = usersGrowth2h.rows.map((r) => ({ date: r.date, count: parseInt(r.count, 10) }));

      const revBucketExpr = `to_char(
        date_trunc('day', (created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Moscow')
        + (floor(EXTRACT(HOUR FROM (created_at AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Moscow') / 2) * 2 || ' hours')::interval,
        'YYYY-MM-DD"T"HH24'
      )`;
      const revenue2h = await db.query<{ date: string; total: string }>(
        `SELECT ${revBucketExpr} AS date, COALESCE(SUM(total), 0)::text AS total
         FROM orders
         WHERE created_at::date >= $1::date AND created_at::date <= $2::date${PAID_ORDERS_WHERE}
         GROUP BY 1 ORDER BY 1`,
        [periodStart, periodEnd]
      );
      revenueByDay = revenue2h.rows.map((r) => ({ date: r.date, total: parseFloat(r.total) || 0 }));

      const avg2h = await db.query<{ date: string; avg_check: string; order_count: string }>(
        `SELECT ${revBucketExpr} AS date,
                (SUM(total) / NULLIF(COUNT(*), 0))::text AS avg_check,
                COUNT(*)::text AS order_count
         FROM orders
         WHERE created_at::date >= $1::date AND created_at::date <= $2::date${PAID_ORDERS_WHERE}
         GROUP BY 1 ORDER BY 1`,
        [periodStart, periodEnd]
      );
      avgCheckByDay = avg2h.rows.map((r) => ({
        date: r.date,
        avgCheck: parseFloat(r.avg_check) || 0,
        orderCount: parseInt(r.order_count, 10) || 0,
      }));
    } else {
      const usersGrowthResult = await db.query<{ date: string; count: string }>(
        `SELECT created_at::date::text AS date, COUNT(*)::text AS count
         FROM users
         WHERE created_at::date >= $1::date AND created_at::date <= $2::date
         GROUP BY created_at::date ORDER BY created_at::date`,
        [periodStart, periodEnd]
      );
      usersGrowth = usersGrowthResult.rows.map((r) => ({ date: r.date, count: parseInt(r.count, 10) }));

      const revenueByDayResult = await db.query<{ date: string; total: string }>(
        `SELECT created_at::date::text AS date, COALESCE(SUM(total), 0)::text AS total
         FROM orders
         WHERE created_at::date >= $1::date AND created_at::date <= $2::date${PAID_ORDERS_WHERE}
         GROUP BY created_at::date ORDER BY created_at::date`,
        [periodStart, periodEnd]
      );
      revenueByDay = revenueByDayResult.rows.map((r) => ({
        date: r.date,
        total: parseFloat(r.total) || 0,
      }));

      const avgCheckByDayResult = await db.query<{ date: string; avg_check: string; order_count: string }>(
        `SELECT created_at::date::text AS date,
                (SUM(total) / NULLIF(COUNT(*), 0))::text AS avg_check,
                COUNT(*)::text AS order_count
         FROM orders
         WHERE created_at::date >= $1::date AND created_at::date <= $2::date${PAID_ORDERS_WHERE}
         GROUP BY created_at::date ORDER BY created_at::date`,
        [periodStart, periodEnd]
      );
      avgCheckByDay = avgCheckByDayResult.rows.map((r) => ({
        date: r.date,
        avgCheck: parseFloat(r.avg_check) || 0,
        orderCount: parseInt(r.order_count, 10) || 0,
      }));
    }

    const sourcesResult = await db.query<{ source: string | null; count: string }>(
      `SELECT COALESCE(source, 'unknown') AS source, COUNT(*)::text AS count
       FROM orders WHERE 1=1${VALID_ORDERS_WHERE}
         AND created_at::date >= $1::date AND created_at::date <= $2::date
       GROUP BY source`,
      [periodStart, periodEnd]
    );
    const trafficSources = sourcesResult.rows.map((r) => ({
      source: r.source || 'unknown',
      count: parseInt(r.count, 10),
    }));

    // Users by source for period: users who have at least one order in period, grouped by first order source
    const usersBySourceResult = await db.query<{ source: string | null; count: string }>(
      `WITH users_in_period AS (
         SELECT DISTINCT user_id FROM orders
         WHERE user_id IS NOT NULL AND created_at::date >= $1::date AND created_at::date <= $2::date${VALID_ORDERS_WHERE}
       ),
       first_source AS (
         SELECT uip.user_id,
                (SELECT o.source FROM orders o WHERE o.user_id = uip.user_id ORDER BY o.created_at ASC LIMIT 1) AS source
         FROM users_in_period uip
       )
       SELECT COALESCE(fs.source, 'unknown') AS source, COUNT(*)::text AS count
       FROM first_source fs
       GROUP BY COALESCE(fs.source, 'unknown')`,
      [periodStart, periodEnd]
    );
    const totalUsersForSource = usersBySourceResult.rows.reduce((s, r) => s + parseInt(r.count, 10), 0);
    const usersBySource = usersBySourceResult.rows.map((r) => ({
      source: r.source || 'unknown',
      count: parseInt(r.count, 10),
      percent: totalUsersForSource > 0 ? (parseInt(r.count, 10) / totalUsersForSource) * 100 : 0,
    }));

    // Source performance for "Источники" tab:
    // transitions = users who came from this source (opened bot via ?start=... link)
    const sourcePerfResult = await db.query<{
      source: string;
      transitions_period: string;
      transitions_total: string;
      orders_period: string;
      revenue_period: string;
      orders_total: string;
      revenue_total: string;
    }>(
      `WITH period_paid AS (
         SELECT COALESCE(source, 'unknown') AS source,
                COUNT(*)::text AS orders_period,
                COALESCE(SUM(total), 0)::text AS revenue_period
         FROM orders
         WHERE created_at::date >= $1::date AND created_at::date <= $2::date${PAID_ORDERS_WHERE}
         GROUP BY COALESCE(source, 'unknown')
       ),
       total_paid AS (
         SELECT COALESCE(source, 'unknown') AS source,
                COUNT(*)::text AS orders_total,
                COALESCE(SUM(total), 0)::text AS revenue_total
         FROM orders
         WHERE 1=1${PAID_ORDERS_WHERE}
         GROUP BY COALESCE(source, 'unknown')
       ),
       transitions_period AS (
         SELECT COALESCE(source, 'unknown') AS source, COUNT(*)::text AS cnt
         FROM users
         WHERE source IS NOT NULL AND source != 'telegram_bot'
           AND created_at::date >= $1::date AND created_at::date <= $2::date
         GROUP BY COALESCE(source, 'unknown')
       ),
       transitions_total AS (
         SELECT COALESCE(source, 'unknown') AS source, COUNT(*)::text AS cnt
         FROM users
         WHERE source IS NOT NULL AND source != 'telegram_bot'
         GROUP BY COALESCE(source, 'unknown')
       ),
       all_sources AS (
         SELECT source FROM period_paid
         UNION SELECT source FROM total_paid
         UNION SELECT source FROM transitions_period
         UNION SELECT source FROM transitions_total
       )
       SELECT s.source,
              COALESCE(trp.cnt, '0') AS transitions_period,
              COALESCE(trt.cnt, '0') AS transitions_total,
              COALESCE(pp.orders_period, '0') AS orders_period,
              COALESCE(pp.revenue_period, '0') AS revenue_period,
              COALESCE(tp.orders_total, '0') AS orders_total,
              COALESCE(tp.revenue_total, '0') AS revenue_total
       FROM all_sources s
       LEFT JOIN transitions_period trp ON trp.source = s.source
       LEFT JOIN transitions_total trt ON trt.source = s.source
       LEFT JOIN period_paid pp ON pp.source = s.source
       LEFT JOIN total_paid tp ON tp.source = s.source
       ORDER BY s.source ASC`,
      [periodStart, periodEnd]
    );
    const sourcePerformance = sourcePerfResult.rows.map((r) => ({
      source: r.source,
      transitionsPeriod: parseInt(r.transitions_period, 10) || 0,
      transitionsTotal: parseInt(r.transitions_total, 10) || 0,
      ordersPeriod: parseInt(r.orders_period, 10) || 0,
      ordersTotal: parseInt(r.orders_total, 10) || 0,
      revenuePeriod: parseFloat(r.revenue_period) || 0,
      revenueTotal: parseFloat(r.revenue_total) || 0,
    }));

    const previousRange = await getPreviousPeriodRange(fromDate!, toDate!);
    const previousMetrics = previousRange ? await getPeriodMetrics(previousRange.from, previousRange.to) : null;
    const periodDays = periodMetrics?.daysInPeriod ?? 1;
    const revenuePerDayAvg = periodDays > 0 ? totalRevenue / periodDays : 0;

    const [top10Clients, avgOrderIntervalDays, retention30, retention7, repeatPercent, cohort, funnel, clientsWithoutOrdersPercent] =
      await Promise.all([
        getTop10Clients(fromDate, toDate),
        getAvgOrderIntervalDays(fromDate, toDate),
        getRetention30Days(fromDate, toDate),
        getRetention7Days(fromDate, toDate),
        getRepeatBuyersPercentPaid(fromDate, toDate),
        getCohortAnalysis(fromDate, toDate),
        getFunnel(fromDate, toDate),
        getClientsWithoutOrdersPercent(fromDate, toDate),
      ]);

    const funnelBase = funnel[0]?.count ?? 0;
    const placed = funnel[1]?.count ?? 0;
    const paid = funnel[2]?.count ?? 0;
    const conversionToOrder = funnelBase > 0 ? (placed / funnelBase) * 100 : 0;
    const conversionToPayment = placed > 0 ? (paid / placed) * 100 : 0;
    const conversionToPaymentFromStart = funnelBase > 0 ? (paid / funnelBase) * 100 : 0;
    const avgOrdersPerClient = activeClientsPeriod > 0 ? orderCount / activeClientsPeriod : 0;
    const ltv = arpu;

    const topSources = [...trafficSources].sort((a, b) => b.count - a.count).slice(0, 10);

    const comparison =
      periodMetrics && previousMetrics && previousMetrics.revenue > 0
        ? {
            newUsersPercent: ((periodMetrics.newUsers - previousMetrics.newUsers) / Math.max(1, previousMetrics.newUsers)) * 100,
            revenuePercent: ((periodMetrics.revenue - previousMetrics.revenue) / previousMetrics.revenue) * 100,
            orderCountPercent: ((periodMetrics.orderCount - previousMetrics.orderCount) / Math.max(1, previousMetrics.orderCount)) * 100,
            grossProfitPercent:
              previousMetrics.grossProfit !== 0
                ? ((periodMetrics.grossProfit - previousMetrics.grossProfit) / Math.abs(previousMetrics.grossProfit)) * 100
                : 0,
          }
        : null;

    res.json(
      buildSuccessResponse({
        metrics: {
          newUsersToday: newToday,
          newUsers7Days: new7,
          newUsers30Days: new30,
          newUsersPeriod: newPeriod,
          totalRevenue,
          cogs,
          grossProfit,
          grossMarginPercent,
          avgCheck,
          conversion: conversionToOrder,
          conversionToOrder,
          conversionToPayment,
          conversionToPaymentFromStart,
          orderCount,
          userCount,
          arpu,
          revenuePerDayAvg,
          activeClients: activeClientsPeriod,
          retention7Days: retention7,
          retention30Days: retention30,
        },
        comparison,
        periodFrom: fromDate ?? undefined,
        periodTo: toDate ?? undefined,
        charts: {
          usersGrowth,
          trafficSources,
          revenueByDay,
          avgCheckByDay,
          chartBucket: isSingleDay ? ('2h' as const) : ('day' as const),
        },
        marketing: {
          usersBySourcePercent: usersBySource,
          repeatPurchasesPercent: repeatPercent,
          avgOrdersPerClient,
          ltv,
          sourcePerformance,
          cohortAnalysis: cohort,
          funnel,
          clientsWithoutOrdersPercent,
          cacPlaceholder: null as number | null,
        },
        top10Clients,
        topSources,
        avgOrderIntervalDays,
      })
    );
  },

  /** GET /api/admin/export?month=YYYY-MM */
  async exportCsv(req: Request, res: Response): Promise<void> {
    assertModuleEnabled('export');
    req.requireAdminPermission?.(ADMIN_PERMISSIONS.EXPORT_CSV);
    req.adminAudit = { action: 'admin.export.csv', targetEntityType: 'users' };
    const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const match = /^(\d{4})-(\d{2})$/.exec(month);
    if (!match) {
      throw new ValidationError('Query month is required (YYYY-MM)');
    }
    const [, year, monthNum] = match;
    const startDate = `${year}-${monthNum}-01`;
    const lastDay = new Date(parseInt(year, 10), parseInt(monthNum, 10), 0).getDate();
    const endDate = `${year}-${monthNum}-${String(lastDay).padStart(2, '0')}`;

    const result = await db.query<UserRow>(
      `SELECT
         u.id,
         u.telegram_id::text,
         u.telegram_username,
         u.name AS name_enc,
         u.phone AS phone_enc,
         u.bonus_balance::text,
         u.created_at,
         (SELECT o.source FROM orders o WHERE o.user_id = u.id ORDER BY o.created_at ASC LIMIT 1) AS source,
         (SELECT COUNT(*)::text FROM orders o WHERE o.user_id = u.id) AS order_count,
         (SELECT COALESCE(SUM(o.total), 0)::text FROM orders o WHERE o.user_id = u.id) AS total_sum
       FROM users u
       WHERE u.created_at::date >= $1::date AND u.created_at::date <= $2::date
       ORDER BY u.created_at ASC`,
      [startDate, endDate]
    );

    const header =
      'ФИО;Телефон;Telegram;Дата регистрации;Источник;Кол-во заказов;Сумма заказов;Бонусы\r\n';
    const rows = result.rows.map((row) => {
      let name = '';
      let phone = '';
      try {
        name = (decrypt(row.name_enc) ?? '').replace(/;/g, ',').replace(/\r?\n/g, ' ');
        phone = (decrypt(row.phone_enc) ?? '').replace(/;/g, ',').replace(/\r?\n/g, ' ');
      } catch {
        name = '';
        phone = '';
      }
      const telegram = row.telegram_username ? `@${row.telegram_username}` : row.telegram_id;
      const createdAt = row.created_at.toISOString().slice(0, 10);
      const source = (row.source ?? '').replace(/;/g, ',');
      const orderCount = row.order_count;
      const totalSum = (parseFloat(row.total_sum) || 0).toFixed(2);
      const bonuses = (parseFloat(row.bonus_balance) || 0).toFixed(2);
      return `${name};${phone};${telegram};${createdAt};${source};${orderCount};${totalSum};${bonuses}`;
    });
    const csv = '\uFEFF' + header + rows.join('\r\n');
    const filename = `clients_${year}_${monthNum}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  },

  /** GET /api/admin/export-period?from=&to=&format=csv|xlsx&type=all|active|no_orders|repeat */
  async exportPeriod(req: Request, res: Response): Promise<void> {
    assertModuleEnabled('export');
    const from = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const to = typeof req.query.to === 'string' ? req.query.to.trim() : '';
    const format = req.query.format === 'xlsx' ? 'xlsx' : 'csv';
    if (format === 'xlsx') req.requireAdminPermission?.(ADMIN_PERMISSIONS.EXPORT_XLSX);
    else req.requireAdminPermission?.(ADMIN_PERMISSIONS.EXPORT_CSV);
    req.adminAudit = { action: `admin.export.period.${format}`, targetEntityType: 'users' };
    const type = (['all', 'active', 'no_orders', 'repeat'] as const).includes(req.query.type as 'all')
      ? (req.query.type as 'all' | 'active' | 'no_orders' | 'repeat')
      : 'all';
    if (!from || !to || isNaN(Date.parse(from)) || isNaN(Date.parse(to))) {
      throw new ValidationError('Query from and to (YYYY-MM-DD) are required');
    }
    const fromDate = from;
    const toDate = to;

    const typeCondition =
      type === 'no_orders'
        ? ' AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id)'
        : type === 'repeat'
          ? ' AND (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) >= 2'
          : type === 'active'
            ? ` AND EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id AND o.created_at::date >= $1::date AND o.created_at::date <= $2::date)`
            : '';

    const countResult = await db.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM users u
       WHERE u.created_at::date >= $1::date AND u.created_at::date <= $2::date${typeCondition}`,
      type === 'active' ? [fromDate, toDate] : [fromDate, toDate]
    );
    const total = parseInt(countResult.rows[0]?.count ?? '0', 10);
    const STREAM_THRESHOLD = 10000;
    const useStream = total > STREAM_THRESHOLD;

    const baseParams = [fromDate, toDate];
    const selectSql = `SELECT u.id, u.telegram_id::text, u.telegram_username, u.name AS name_enc, u.phone AS phone_enc,
         u.bonus_balance::text, u.created_at,
         (SELECT o.source FROM orders o WHERE o.user_id = u.id ORDER BY o.created_at ASC LIMIT 1) AS source,
         (SELECT COUNT(*)::text FROM orders o WHERE o.user_id = u.id) AS order_count,
         (SELECT COALESCE(SUM(o.total), 0)::text FROM orders o WHERE o.user_id = u.id) AS total_sum
       FROM users u
       WHERE u.created_at::date >= $1::date AND u.created_at::date <= $2::date${typeCondition}
       ORDER BY u.created_at ASC`;

    const rowToCsv = (row: UserRow): string => {
      let name = '';
      let phone = '';
      try {
        name = (decrypt(row.name_enc) ?? '').replace(/;/g, ',').replace(/\r?\n/g, ' ');
        phone = (decrypt(row.phone_enc) ?? '').replace(/;/g, ',').replace(/\r?\n/g, ' ');
      } catch {
        name = '';
        phone = '';
      }
      const telegram = row.telegram_username ? `@${row.telegram_username}` : row.telegram_id;
      const createdAt = row.created_at.toISOString().slice(0, 10);
      const source = (row.source ?? '').replace(/;/g, ',');
      const orderCount = row.order_count;
      const totalSum = (parseFloat(row.total_sum) || 0).toFixed(2);
      const bonuses = (parseFloat(row.bonus_balance) || 0).toFixed(2);
      return `${name};${phone};${telegram};${createdAt};${source};${orderCount};${totalSum};${bonuses}`;
    };

    const filenameBase = `clients_${fromDate.replace(/-/g, '_')}_${toDate.replace(/-/g, '_')}`;

    if (format === 'xlsx') {
      const exceljsMod = await import('exceljs');
      const ExcelJS = (exceljsMod as { default?: { Workbook: new () => { addWorksheet: (n: string, o?: unknown) => { addRow: (d: unknown[]) => void; getRow: (n: number) => { font: unknown }; }; xlsx: { writeBuffer(): Promise<ArrayBuffer> }; }; }; }).default;
      if (!ExcelJS?.Workbook) throw new ValidationError('XLSX export not available');
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Клиенты', { views: [{ state: 'frozen', ySplit: 1 }] });
      const headerRow = ['ФИО', 'Телефон', 'Telegram', 'Дата регистрации', 'Источник', 'Кол-во заказов', 'Сумма заказов', 'Бонусы'];
      ws.addRow(headerRow);
      ws.getRow(1).font = { bold: true };

      if (useStream) {
        const BATCH = 2000;
        for (let offset = 0; offset < total; offset += BATCH) {
          const result = await db.query<UserRow>(`${selectSql} LIMIT $3 OFFSET $4`, [...baseParams, BATCH, offset]);
          for (const row of result.rows) {
            let name = '';
            let phone = '';
            try {
              name = decrypt(row.name_enc) ?? '';
              phone = decrypt(row.phone_enc) ?? '';
            } catch {
              name = '';
              phone = '';
            }
            const telegram = row.telegram_username ? `@${row.telegram_username}` : row.telegram_id;
            ws.addRow([
              name,
              phone,
              telegram,
              row.created_at.toISOString().slice(0, 10),
              row.source ?? '',
              parseInt(row.order_count, 10) || 0,
              parseFloat(row.total_sum) || 0,
              parseFloat(row.bonus_balance) || 0,
            ]);
          }
        }
      } else {
        const result = await db.query<UserRow>(selectSql, baseParams);
        for (const row of result.rows) {
          let name = '';
          let phone = '';
          try {
            name = decrypt(row.name_enc) ?? '';
            phone = decrypt(row.phone_enc) ?? '';
          } catch {
            name = '';
            phone = '';
          }
          const telegram = row.telegram_username ? `@${row.telegram_username}` : row.telegram_id;
          ws.addRow([
            name,
            phone,
            telegram,
            row.created_at.toISOString().slice(0, 10),
            row.source ?? '',
            parseInt(row.order_count, 10) || 0,
            parseFloat(row.total_sum) || 0,
            parseFloat(row.bonus_balance) || 0,
          ]);
        }
      }
      const buf = await wb.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.xlsx"`);
      res.send(Buffer.from(buf));
      return;
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.csv"`);
    res.write('\uFEFF');
    const header = 'ФИО;Телефон;Telegram;Дата регистрации;Источник;Кол-во заказов;Сумма заказов;Бонусы\r\n';
    res.write(header);

    if (useStream) {
      const BATCH = 2000;
      for (let offset = 0; offset < total; offset += BATCH) {
        const result = await db.query<UserRow>(`${selectSql} LIMIT $3 OFFSET $4`, [...baseParams, BATCH, offset]);
        const chunk = result.rows.map(rowToCsv).join('\r\n') + (offset + result.rows.length < total ? '\r\n' : '');
        res.write(chunk);
      }
    } else {
      const result = await db.query<UserRow>(selectSql, baseParams);
      res.write(result.rows.map(rowToCsv).join('\r\n'));
    }
    res.end();
  },

  /** GET /api/admin/export/users-report?format=csv|xlsx|json — users with orders placed vs paid, newest first */
  async exportUsersReport(req: Request, res: Response): Promise<void> {
    assertModuleEnabled('export');
    const format = (req.query.format === 'xlsx' ? 'xlsx' : req.query.format === 'json' ? 'json' : 'csv') as 'csv' | 'xlsx' | 'json';
    if (format === 'xlsx') req.requireAdminPermission?.(ADMIN_PERMISSIONS.USERS_EXPORT_XLSX);
    else req.requireAdminPermission?.(ADMIN_PERMISSIONS.USERS_EXPORT_CSV);
    req.adminAudit = { action: `admin.export.users_report.${format}`, targetEntityType: 'users' };

    const selectReportSql = `WITH paid_orders AS (
         SELECT o.id, o.user_id, o.total
         FROM orders o
         WHERE o.user_id IS NOT NULL${PAID_ORDERS_SUB}
       ),
       paid_cogs AS (
         SELECT po.user_id, COALESCE(SUM(COALESCE(p.cost_price, 0) * oi.quantity), 0)::text AS paid_cogs
         FROM paid_orders po
         LEFT JOIN order_items oi ON oi.order_id = po.id
         LEFT JOIN products p ON p.id = oi.product_id
         GROUP BY po.user_id
       )
       SELECT u.id, u.telegram_id::text, u.telegram_username, u.name AS name_enc, u.phone AS phone_enc,
         u.bonus_balance::text, u.created_at,
         (SELECT o.source FROM orders o WHERE o.user_id = u.id ORDER BY o.created_at ASC LIMIT 1) AS source,
         (SELECT COUNT(*)::text FROM orders o WHERE o.user_id = u.id) AS order_count,
         (SELECT COUNT(*)::text FROM orders o WHERE o.user_id = u.id${PAID_ORDERS_SUB}) AS order_count_paid,
         (SELECT COALESCE(SUM(o.total), 0)::text FROM orders o WHERE o.user_id = u.id) AS total_sum,
         (SELECT COALESCE(SUM(o.total), 0)::text FROM orders o WHERE o.user_id = u.id${PAID_ORDERS_SUB}) AS total_paid,
         COALESCE(pc.paid_cogs, '0') AS paid_cogs,
         (
           COALESCE((SELECT SUM(o.total) FROM orders o WHERE o.user_id = u.id${PAID_ORDERS_SUB}), 0)
           - COALESCE(pc.paid_cogs::numeric, 0)
         )::text AS gross_profit,
         (
           CASE
             WHEN COALESCE((SELECT SUM(o.total) FROM orders o WHERE o.user_id = u.id${PAID_ORDERS_SUB}), 0) > 0
             THEN (
               (
                 COALESCE((SELECT SUM(o.total) FROM orders o WHERE o.user_id = u.id${PAID_ORDERS_SUB}), 0)
                 - COALESCE(pc.paid_cogs::numeric, 0)
               ) / COALESCE((SELECT SUM(o.total) FROM orders o WHERE o.user_id = u.id${PAID_ORDERS_SUB}), 1)
             ) * 100
             ELSE 0
           END
         )::text AS gross_margin_percent
       FROM users u
       LEFT JOIN paid_cogs pc ON pc.user_id = u.id
       ORDER BY u.created_at DESC`;

    const result = await db.query<UserReportRow>(selectReportSql, []);

    if (format === 'json') {
      const rows = result.rows.map((row) => {
        let name = '';
        let phone = '';
        try {
          name = decrypt(row.name_enc) ?? '';
          phone = decrypt(row.phone_enc) ?? '';
        } catch {
          name = '';
          phone = '';
        }
        const createdAt = row.created_at instanceof Date ? row.created_at.toISOString().slice(0, 10) : String(row.created_at ?? '').slice(0, 10);
        return {
          name,
          phone,
          telegram: row.telegram_username ? `@${row.telegram_username}` : row.telegram_id,
          source: row.source ?? '',
          createdAt,
          orderCount: parseInt(row.order_count, 10) || 0,
          orderCountPaid: parseInt(row.order_count_paid, 10) || 0,
          totalSum: parseFloat(row.total_sum) || 0,
          totalPaid: parseFloat(row.total_paid) || 0,
          paidCogs: parseFloat(row.paid_cogs) || 0,
          grossProfit: parseFloat(row.gross_profit) || 0,
          grossMarginPercent: parseFloat(row.gross_margin_percent) || 0,
        };
      });
      res.json(buildSuccessResponse(rows));
      return;
    }

    const rowToCsv = (row: UserReportRow): string => {
      let name = '';
      let phone = '';
      try {
        name = (decrypt(row.name_enc) ?? '').replace(/;/g, ',').replace(/\r?\n/g, ' ');
        phone = (decrypt(row.phone_enc) ?? '').replace(/;/g, ',').replace(/\r?\n/g, ' ');
      } catch {
        name = '';
        phone = '';
      }
      const telegram = row.telegram_username ? `@${row.telegram_username}` : row.telegram_id;
      const createdAt = row.created_at instanceof Date ? row.created_at.toISOString().slice(0, 10) : String(row.created_at ?? '').slice(0, 10);
      const orderCount = row.order_count;
      const orderCountPaid = row.order_count_paid;
      const totalSum = (parseFloat(row.total_sum) || 0).toFixed(2);
      const totalPaid = (parseFloat(row.total_paid) || 0).toFixed(2);
      const source = (row.source ?? '').replace(/;/g, ',');
      const paidCogs = (parseFloat(row.paid_cogs) || 0).toFixed(2);
      const grossProfit = (parseFloat(row.gross_profit) || 0).toFixed(2);
      const grossMarginPercent = (parseFloat(row.gross_margin_percent) || 0).toFixed(2);
      return `${name};${phone};${telegram};${createdAt};${source};${orderCount};${orderCountPaid};${totalSum};${totalPaid};${paidCogs};${grossProfit};${grossMarginPercent}`;
    };

    const filenameBase = 'users_report';
    const headerCsv = 'ФИО;Телефон;Telegram;Дата регистрации;Источник;Заказов оформлено;Заказов оплачено;Сумма оформленных;Сумма оплаченных;Себестоимость оплаченных;Валовая прибыль;Маржинальность,%\r\n';

    if (format === 'xlsx') {
      const exceljsMod = await import('exceljs');
      const ExcelJS = (exceljsMod as { default?: { Workbook: new () => { addWorksheet: (n: string, o?: unknown) => { addRow: (d: unknown[]) => void; getRow: (n: number) => { font: unknown }; }; xlsx: { writeBuffer(): Promise<ArrayBuffer> }; }; }; }).default;
      if (!ExcelJS?.Workbook) throw new ValidationError('XLSX export not available');
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Пользователи', { views: [{ state: 'frozen', ySplit: 1 }] });
      const headerRow = ['ФИО', 'Телефон', 'Telegram', 'Дата регистрации', 'Источник', 'Заказов оформлено', 'Заказов оплачено', 'Сумма оформленных', 'Сумма оплаченных', 'Себестоимость оплаченных', 'Валовая прибыль', 'Маржинальность,%'];
      ws.addRow(headerRow);
      ws.getRow(1).font = { bold: true };
      for (const row of result.rows) {
        let name = '';
        let phone = '';
        try {
          name = decrypt(row.name_enc) ?? '';
          phone = decrypt(row.phone_enc) ?? '';
        } catch {
          name = '';
          phone = '';
        }
        const telegram = row.telegram_username ? `@${row.telegram_username}` : row.telegram_id;
        const createdAt = row.created_at instanceof Date ? row.created_at.toISOString().slice(0, 10) : String(row.created_at ?? '').slice(0, 10);
        ws.addRow([
          name,
          phone,
          telegram,
          createdAt,
            row.source ?? '',
          parseInt(row.order_count, 10) || 0,
          parseInt(row.order_count_paid, 10) || 0,
          parseFloat(row.total_sum) || 0,
          parseFloat(row.total_paid) || 0,
            parseFloat(row.paid_cogs) || 0,
            parseFloat(row.gross_profit) || 0,
            parseFloat(row.gross_margin_percent) || 0,
        ]);
      }
      const buf = await wb.xlsx.writeBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.xlsx"`);
      res.send(Buffer.from(buf));
      return;
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.csv"`);
    const csv = '\uFEFF' + headerCsv + result.rows.map(rowToCsv).join('\r\n');
    res.send(csv);
  },
};
