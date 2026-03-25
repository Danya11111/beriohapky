import { expect, test } from '@playwright/test';

const nowIso = new Date('2026-03-25T10:00:00.000Z').toISOString();

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const initData = 'query_id=test&user=%7B%22id%22%3A111%7D&hash=test';
    window.localStorage.setItem('tg_webapp_init_data_v1', initData);
    window.localStorage.setItem('tg_webapp_init_data_ts_v1', String(Date.now()));
    (window as unknown as { Telegram: unknown }).Telegram = {
      WebApp: {
        initData,
        colorScheme: 'light',
        ready: () => undefined,
        expand: () => undefined,
        setHeaderColor: () => undefined,
        setBackgroundColor: () => undefined,
        onEvent: () => undefined,
        disableClosingConfirmation: () => undefined,
        disableVerticalSwipes: () => undefined,
        BackButton: { onClick: () => undefined },
      },
    };
  });

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    if (!path.startsWith('/api/')) {
      await route.continue();
      return;
    }

    const ok = (data: unknown, extra: Record<string, unknown> = {}) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data, ...extra }),
      });

    if (path === '/api/users/me') {
      return ok({
        telegramId: 111,
        username: 'admin',
        name: 'Admin',
        phone: null,
        email: null,
        isAdmin: true,
        privacyPolicyAcceptedAt: nowIso,
        bonus: { balance: 0, totalSpent: 0, cashbackPercent: 5, welcomeBonus: 500, maxSpendPercent: 10 },
      });
    }
    if (path === '/api/admin/config') {
      return ok({
        access: { catalog: true, main: true },
        modules: { dashboard: true, users: true, export: true, forecast: true, marketing: true, promocodes: true },
        features: { cohorts: true, funnel: true, retention30: true, top10: true, avgInterval: true, exportXlsx: true, forecast: true },
        permissions: [
          'admin.dashboard.view',
          'admin.catalog.view',
          'admin.catalog.create',
          'admin.catalog.update',
          'admin.catalog.delete',
          'admin.catalog.reorder',
          'admin.users.view',
          'admin.promocodes.view',
          'admin.promocodes.update',
          'admin.promocodes.delete',
          'admin.audit.view',
        ],
      });
    }
    if (path === '/api/admin/analytics') {
      return ok({
        metrics: { totalRevenue: 10000, cogs: 6000, grossProfit: 4000, grossMarginPercent: 40, avgCheck: 5000, conversion: 10, orderCount: 2, userCount: 10, newUsersPeriod: 4, activeClients: 2, arpu: 5000, retention7Days: 0, retention30Days: 0, conversionToOrder: 10, conversionToPayment: 50, conversionToPaymentFromStart: 5 },
        comparison: { newUsersPercent: 0, revenuePercent: 0, orderCountPercent: 0, grossProfitPercent: 0 },
        periodFrom: '2026-03-01',
        periodTo: '2026-03-25',
        charts: {
          usersGrowth: [{ date: '2026-03-25', count: 4 }],
          trafficSources: [{ source: 'vk', count: 4 }],
          revenueByDay: [{ date: '2026-03-25', total: 10000 }],
          avgCheckByDay: [{ date: '2026-03-25', avgCheck: 5000, orderCount: 2 }],
          chartBucket: 'day',
        },
        marketing: { usersBySourcePercent: [{ source: 'vk', count: 4, percent: 100 }], repeatPurchasesPercent: 0, avgOrdersPerClient: 1, ltv: 5000, funnel: [] },
      });
    }
    if (path === '/api/admin/attribution-health') {
      return ok({
        status: 'ok',
        counters: { pendingActive: 1, pendingExpiredUnconsumed: 0, usersWithPrimarySource: 10, usersWithoutPrimarySource: 1 },
        diagnostics: { driftSummary: { errorsCount: 0, warningsCount: 0 }, operatorHints: ['Проверяйте просроченные payload ежедневно'] },
      });
    }
    if (path === '/api/admin/users') {
      return ok(
        [
          {
            id: 42,
            name: 'Иван',
            phone: '+79990001122',
            telegramUsername: 'ivan',
            telegramId: '4242',
            createdAt: '2026-03-20T10:00:00.000Z',
            source: 'vk',
            orderCount: 3,
            totalSum: 9000,
            bonusBalance: 200,
          },
        ],
        { pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }
      );
    }
    if (path === '/api/admin/users/42') {
      return ok({
        id: 42,
        telegramId: '4242',
        telegramUsername: 'ivan',
        name: 'Иван',
        phone: '+79990001122',
        source: 'vk',
        bonusBalance: 200,
        createdAt: '2026-03-20T10:00:00.000Z',
        orderCount: 3,
        totalSum: 9000,
        paidOrderCount: 2,
        paidTotalSum: 7000,
        lastOrderAt: '2026-03-22T10:00:00.000Z',
        recentOrders: [],
      });
    }
    if (path === '/api/admin/catalog/categories') {
      if (req.method() === 'GET') {
        return ok([{ id: 5, name: 'Букеты', sort_order: 0, is_active: true }]);
      }
      return ok({});
    }
    if (path === '/api/admin/catalog/products') {
      if (req.method() === 'GET') {
        return ok({
          items: [
            {
              id: 10,
              category_id: 5,
              category_name: 'Букеты',
              name: 'Розы',
              price: 3000,
              images: [],
              in_stock: true,
              is_hit: false,
              sort_order: 0,
              is_active: true,
            },
          ],
        });
      }
      return ok({});
    }
    if (path === '/api/admin/catalog/categories/reorder' || path === '/api/admin/catalog/products/reorder') {
      return ok({});
    }
    if (path === '/api/admin/promocodes') {
      if (req.method() === 'GET') {
        return ok([
          {
            id: 7,
            code: 'WELCOME10',
            description: 'test',
            discountType: 'percent',
            discountValue: 10,
            minOrderSum: 0,
            usageLimit: null,
            usageCount: 0,
            startsAt: null,
            endsAt: null,
            isActive: true,
            createdAt: null,
            updatedAt: null,
          },
        ]);
      }
      return ok({});
    }
    if (path === '/api/admin/promocodes/7') {
      return ok({});
    }
    if (path === '/api/admin/audit-log') {
      const beforeId = url.searchParams.get('beforeId');
      if (beforeId) {
        return ok({ items: [], pageInfo: { limit: 50, hasMore: false, nextBeforeId: null } });
      }
      return ok({
        items: [
          {
            id: '100',
            actorTelegramId: '4242',
            role: null,
            actionType: 'admin.catalog.product.update',
            entityType: 'product',
            entityId: '10',
            entityLabel: 'Роза',
            reason: null,
            changeSummary: null,
            status: 'success',
            statusCode: 200,
            durationMs: 20,
            method: 'PUT',
            path: '/api/admin/catalog/products/10',
            createdAt: '2026-03-25T10:00:00.000Z',
          },
        ],
        pageInfo: { limit: 50, hasMore: true, nextBeforeId: '100' },
      });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: {} }) });
  });
});

test('opens admin layout and dashboard ops block', async ({ page }) => {
  await page.goto('/admin/dashboard');
  await expect(page.getByText('Панель управления')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('admin-ops-card')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('admin-ops-refresh').click();
  await expect(page.getByTestId('admin-ops-state')).toContainText('Состояние: стабильно');
});

test('opens user details drawer from deep-link', async ({ page }) => {
  await page.goto('/admin/users?userId=42');
  await expect(page.getByText('Детали пользователя')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Telegram ID: 4242')).toBeVisible({ timeout: 20_000 });
});

test('opens catalog product deep-link and reorder section', async ({ page }) => {
  await page.goto('/admin/catalog?tab=products&productId=10');
  await expect(page.getByTestId('admin-catalog-product-name-input')).toHaveValue('Розы', { timeout: 20_000 });
  await page.goto('/admin/catalog?tab=order');
  await expect(page.getByText('Сохранить порядок категорий')).toBeVisible({ timeout: 20_000 });
});

test('opens promocode deep-link and destructive confirm flow', async ({ page }) => {
  await page.goto('/admin/promocodes?promocodeId=7');
  await expect(page.getByTestId('admin-promocode-code-input')).toHaveValue('WELCOME10', { timeout: 20_000 });
  await page.getByTestId('admin-promocode-delete-7').click();
  await expect(page.getByText('Удаление промокода')).toBeVisible();
});

test('audit load more and object link navigation', async ({ page }) => {
  await page.goto('/admin/audit');
  await expect(page.getByTestId('admin-audit-entry-100')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('admin-audit-load-more').click();
  await page.getByTestId('admin-audit-entity-link-100').click();
  await expect(page).toHaveURL(/\/admin\/catalog\?tab=products&productId=10/);
});

