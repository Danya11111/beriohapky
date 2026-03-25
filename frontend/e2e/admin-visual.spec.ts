import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const initData = 'query_id=visual&user=%7B%22id%22%3A111%7D&hash=visual';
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
    const ok = (data: unknown) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data }),
      });

    if (path === '/api/users/me') return ok({ telegramId: 111, isAdmin: true, privacyPolicyAcceptedAt: new Date().toISOString(), bonus: { balance: 0, totalSpent: 0, cashbackPercent: 5, welcomeBonus: 500, maxSpendPercent: 10 } });
    if (path === '/api/admin/config') return ok({ access: { catalog: true, main: true }, modules: { dashboard: true, users: true, export: true, forecast: true, marketing: true, promocodes: true }, features: { cohorts: true, funnel: true, retention30: true, top10: true, avgInterval: true, exportXlsx: true, forecast: true }, permissions: ['admin.dashboard.view', 'admin.catalog.view', 'admin.users.view', 'admin.promocodes.view', 'admin.audit.view'] });
    if (path === '/api/admin/analytics') return ok({ metrics: { totalRevenue: 10000, cogs: 5000, grossProfit: 5000, grossMarginPercent: 50, avgCheck: 5000, conversion: 10, orderCount: 2, userCount: 10, newUsersPeriod: 3, activeClients: 2 }, comparison: null, periodFrom: '2026-03-01', periodTo: '2026-03-25', charts: { usersGrowth: [{ date: '2026-03-25', count: 3 }], trafficSources: [{ source: 'vk', count: 3 }], revenueByDay: [{ date: '2026-03-25', total: 10000 }], avgCheckByDay: [{ date: '2026-03-25', avgCheck: 5000, orderCount: 2 }], chartBucket: 'day' }, marketing: { usersBySourcePercent: [{ source: 'vk', count: 3, percent: 100 }], repeatPurchasesPercent: 0, avgOrdersPerClient: 1, ltv: 5000, funnel: [] } });
    if (path === '/api/admin/attribution-health') return ok({ status: 'ok', counters: { pendingActive: 1, pendingExpiredUnconsumed: 0, usersWithPrimarySource: 10, usersWithoutPrimarySource: 1 }, diagnostics: { driftSummary: { errorsCount: 0, warningsCount: 0 }, operatorHints: ['Проверяйте просроченные payload ежедневно'] } });
    if (path === '/api/admin/users') return ok([{ id: 1, name: 'Визуальный Тест', phone: '+79998887766', telegramUsername: 'visual', telegramId: '1001', createdAt: '2026-03-24T10:00:00.000Z', source: 'vk', orderCount: 2, totalSum: 5000, bonusBalance: 100 }]);
    if (path === '/api/admin/catalog/categories') return ok([{ id: 1, name: 'Букеты', sort_order: 0, is_active: true }]);
    if (path === '/api/admin/catalog/products') return ok({ items: [{ id: 1, category_id: 1, category_name: 'Букеты', name: 'Розы', price: 3500, images: [], in_stock: true, is_hit: false, sort_order: 0, is_active: true }] });
    if (path === '/api/admin/promocodes') return ok([{ id: 1, code: 'WELCOME10', description: 'desc', discountType: 'percent', discountValue: 10, minOrderSum: 0, usageLimit: null, usageCount: 0, startsAt: null, endsAt: null, isActive: true, createdAt: null, updatedAt: null }]);
    if (path === '/api/admin/audit-log') return ok({ items: [{ id: '1', actorTelegramId: '111', role: null, actionType: 'admin.catalog.product.update', entityType: 'product', entityId: '1', entityLabel: 'Розы', reason: null, changeSummary: 'price: 3000 -> 3500', status: 'success', statusCode: 200, durationMs: 20, method: 'PUT', path: '/api/admin/catalog/products/1', createdAt: '2026-03-25T10:00:00.000Z' }], pageInfo: { hasMore: false, nextBeforeId: null, limit: 50 } });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: {} }) });
  });
});

test('admin key pages visual baseline', async ({ page }) => {
  await page.goto('/admin/dashboard');
  await expect(page).toHaveScreenshot('admin-dashboard.png', { fullPage: true });

  await page.goto('/admin/users');
  await expect(page).toHaveScreenshot('admin-users.png', { fullPage: true });

  await page.goto('/admin/catalog');
  await expect(page).toHaveScreenshot('admin-catalog.png', { fullPage: true });

  await page.goto('/admin/promocodes');
  await expect(page).toHaveScreenshot('admin-promocodes.png', { fullPage: true });

  await page.goto('/admin/audit');
  await expect(page).toHaveScreenshot('admin-audit.png', { fullPage: true });
});

