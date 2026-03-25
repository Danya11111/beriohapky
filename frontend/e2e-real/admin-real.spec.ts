import { expect, test } from '@playwright/test';

test('real backend admin critical workflow', async ({ page }) => {
  await page.addInitScript(() => {
    const initData = 'query_id=real&user=%7B%22id%22%3A111%7D&hash=real';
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

  await page.goto('/admin/dashboard');
  await expect(page.getByText('Панель управления')).toBeVisible();
  await expect(page.getByTestId('admin-ops-card')).toBeVisible();

  await page.goto('/admin/users');
  await expect(page.getByText('Пользователи')).toBeVisible();
  await page.getByTestId('admin-users-open-1').click();
  await expect(page.getByText('Детали пользователя')).toBeVisible();

  await page.goto('/admin/catalog?tab=products&productId=1');
  await expect(page.getByTestId('admin-catalog-product-name-input')).toBeVisible();
  await page.getByRole('button', { name: 'Сохранить' }).first().click();

  await page.goto('/admin/promocodes?promocodeId=1');
  await expect(page.getByTestId('admin-promocode-code-input')).toBeVisible();
  await page.getByRole('button', { name: 'Сохранить' }).first().click();

  await page.goto('/admin/audit');
  await expect(page.getByText('Журнал действий')).toBeVisible();
  await page.getByTestId('admin-audit-filter-q').fill('admin.catalog.product.update');
  await page.getByRole('button', { name: 'Применить фильтры' }).click();
  await expect(page.getByText('Изменения:')).toBeVisible();
});

